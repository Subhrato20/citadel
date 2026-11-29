import type { LibraryBookQuery } from "@/bindings";
import type { FolderEpub } from "./epub-folder";
import { describe, expect, it, vi } from "vitest";
import {
	createEpubFolderLibrary,
	folderContributorCredits,
} from "./epub-folder";

const query: LibraryBookQuery = {
	text: null,
	author_id: null,
	series_id: null,
	tag_id: null,
	publisher_id: null,
	hide_read: false,
	sort: "TitleAsc",
	limit: null,
	offset: 0,
};

const epub = (
	path: string,
	title: string,
	extras: Partial<FolderEpub> = {},
): FolderEpub => ({
	path,
	name: path.split("/").at(-1) ?? path,
	title,
	authorNames: [],
	publisher: null,
	language: null,
	tags: [],
	modifiedAt: null,
	coverUrl: null,
	revision: "test-1",
	...extras,
});

describe("EPUB folder library", () => {
	it("shows contributor roles without adding translators or editors to the author index", async () => {
		const library = await createEpubFolderLibrary(async () => [
			epub("/Books/book.epub", "The Stranger", {
				authorNames: ["Albert Camus"],
				credits: [
					["Albert Camus", "aut"],
					["Matthew Ward", "trl"],
					["An Editor", "edt"],
				],
			}),
		]);
		const {
			items: [book],
		} = await library.queryBooks(query);
		expect(book && folderContributorCredits(book)).toBe(
			"Albert Camus (author), Matthew Ward (translator), An Editor (editor)",
		);
		expect((await library.listAuthors()).map(({ name }) => name)).toEqual([
			"Albert Camus",
		]);
	});

	it("loads, filters and pages the existing files with their original paths", async () => {
		const first = epub("/Books/été/first.epub", "First Book", {
			authorNames: ["Emilia Lee"],
			coverUrl: "asset://localhost/first.jpg",
			tags: ["Fiction"],
		});
		const library = await createEpubFolderLibrary(async () => [
			epub("/Books/second.epub", "Second Book", {
				authorNames: ["Emilia Lee"],
				publisher: "Example Press",
			}),
			first,
		]);

		const secondPage = await library.queryBooks({
			...query,
			limit: 1,
			offset: 1,
		});
		expect(secondPage.total).toBe(2);
		expect(secondPage.items.map(({ title }) => title)).toEqual(["Second Book"]);
		expect(await library.queryBooks({ ...query, limit: 0 })).toEqual({
			items: [],
			total: 2,
		});
		const [author] = await library.listAuthors();
		const [tag] = await library.listTags();
		const [publisher] = await library.listPublishers();
		expect(author).toMatchObject({ name: "Emilia Lee", book_count: 2 });
		expect(tag).toMatchObject({ name: "Fiction", book_count: 1 });
		expect(publisher).toMatchObject({ name: "Example Press", book_count: 1 });
		const { items, total } = await library.queryBooks({
			...query,
			text: "eMiLIA",
			author_id: author?.id ?? null,
			tag_id: tag?.id ?? null,
		});
		expect(total).toBe(1);
		const book = items[0];
		expect(book).toMatchObject({
			title: first.title,
			cover_image: { url: first.coverUrl },
			file_list: [
				{ Local: { path: first.path, mime_type: "application/epub+zip" } },
			],
		});
		expect(book?.id).toMatch(/^[A-Za-z0-9_-]+$/);
		expect(library.getDefaultFilePathForBook(book?.id ?? "")).toBe(first.path);
		expect(
			(
				await library.queryBooks({
					...query,
					publisher_id: publisher?.id ?? null,
					hide_read: true,
				})
			).items,
		).toEqual(secondPage.items);
		expect(await library.queryBooks({ ...query, tag_id: -1 })).toEqual({
			items: [],
			total: 0,
		});
		expect(library.readOnly).toBe(true);
		expect(library.uploads).toBeUndefined();
		await expect(library.deleteBooks([book?.id ?? ""])).rejects.toThrow(
			/read-only/i,
		);
	});

	it("refreshes additions, removals and edits while retaining the original identity", async () => {
		const first = epub("/Books/one.epub", "Old title");
		const removed = epub("/Books/two.epub", "Removed title");
		let files = [first, removed];
		const scan = vi.fn(async () => files);
		const library = await createEpubFolderLibrary(scan);
		const before = await library.queryBooks(query);
		const firstId = before.items[0]?.id ?? "";
		const removedId = before.items[1]?.id ?? "";

		files = [removed, first];
		expect(await library.refreshFolder?.()).toBe(false);
		files = [
			{ ...first, title: "Updated title", revision: "test-2" },
			epub("/Books/nested/new.epub", "New title"),
		];
		expect(await library.refreshFolder?.()).toBe(true);
		expect(await library.getBook(firstId)).toMatchObject({
			title: "Updated title",
		});
		await expect(library.getBook(removedId)).rejects.toThrow(
			/no longer|not found/i,
		);
		expect(
			(await library.queryBooks(query)).items.map(({ title }) => title),
		).toEqual(["New title", "Updated title"]);
		scan.mockRejectedValueOnce(new Error("Volume unavailable"));
		await expect(library.refreshFolder?.()).rejects.toThrow(
			"Volume unavailable",
		);
		expect((await library.queryBooks(query)).total).toBe(2);
		files = [];
		expect(await library.refreshFolder?.()).toBe(true);
		expect(await library.queryBooks(query)).toEqual({ items: [], total: 0 });
	});

	it("reuses the opening scan and coalesces overlapping refreshes", async () => {
		const book = epub("/Books/one.epub", "First Book");
		const scan = vi.fn(async () => [book]);
		const library = await createEpubFolderLibrary(scan, [book]);

		expect((await library.queryBooks(query)).total).toBe(1);
		expect(scan).not.toHaveBeenCalled();
		await expect(
			Promise.all([library.refreshFolder?.(), library.refreshFolder?.()]),
		).resolves.toEqual([false, false]);
		expect(scan).toHaveBeenCalledTimes(1);
	});
});
