import type {
	LibraryAuthor,
	LibraryBook,
	LibraryBookQuery,
	BookSortOrder,
} from "@/bindings";
import type { Library } from "./types";
import { primaryLocalPath } from "@/lib/book-files";
import { BookDeletion } from "./types";

export interface FolderEpub {
	path: string;
	name: string;
	title: string;
	authorNames: string[];
	credits?: [string, string][];
	publisher: string | null;
	language: string | null;
	tags: string[];
	modifiedAt: string | null;
	coverUrl: string | null;
	revision: string;
}

interface NamedFacet {
	id: number;
	name: string;
	book_count: number;
}

const collator = new Intl.Collator(undefined, {
	sensitivity: "base",
	numeric: true,
});
const compareNames = (a: { name: string }, b: { name: string }) =>
	collator.compare(a.name, b.name);
const formatMimeType = (path: string): string => {
	const extension = path.split(".").pop()?.toLowerCase() ?? "";
	const types: Record<string, string> = {
		epub: "application/epub+zip",
		pdf: "application/pdf",
		mobi: "application/x-mobipocket-ebook",
		mob: "application/x-mobipocket-ebook",
		azw: "application/vnd.amazon.ebook",
		awz: "application/vnd.amazon.ebook",
		azw3: "application/vnd.amazon.ebook-kf8",
		cbz: "application/vnd.comicbook+zip",
		cbr: "application/vnd.comicbook-rar",
		fb2: "application/x-fictionbook+xml",
		djvu: "image/vnd.djvu",
		djv: "image/vnd.djvu",
		txt: "text/plain",
		rtf: "application/rtf",
		html: "text/html",
		htm: "text/html",
		docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		odt: "application/vnd.oasis.opendocument.text",
	};
	return types[extension] ?? "application/octet-stream";
};
const epoch = "1970-01-01T00:00:00Z";
const encoder = new TextEncoder();
const routeId = (value: string): string =>
	btoa(
		Array.from(encoder.encode(value), (byte) => String.fromCharCode(byte)).join(
			"",
		),
	)
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(/=+$/, "");

const facetId = (name: string): number => {
	let hash = 2166136261;
	for (const byte of encoder.encode(name))
		hash = Math.imul(hash ^ byte, 16777619);
	return hash & 0x7fffffff;
};

const namedFacets = (names: Iterable<string>): Map<number, NamedFacet> => {
	const counts = new Map<string, number>();
	for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
	const facets = new Map<number, NamedFacet>();
	for (const [name, book_count] of [...counts].sort(([a], [b]) =>
		a.localeCompare(b),
	)) {
		let id = facetId(name);
		while (facets.has(id)) id = (id + 1) & 0x7fffffff;
		facets.set(id, { id, name, book_count });
	}
	return facets;
};

const ROLE_LABELS = new Map([
	["aut", "author"],
	["trl", "translator"],
	["edt", "editor"],
]);

interface FolderBook extends LibraryBook {
	contributorCredits: string;
}

export const folderContributorCredits = (
	book: LibraryBook,
): string | undefined =>
	"contributorCredits" in book && typeof book.contributorCredits === "string"
		? book.contributorCredits
		: undefined;

const folderSnapshot = (input: FolderEpub[]) => {
	const entries = new Map(input.map((file) => [file.path, file]));
	const files = [...entries.values()];
	const authors = new Map<string, LibraryAuthor>();
	for (const { authorNames } of files) {
		for (const name of new Set(authorNames)) {
			const existing = authors.get(name);
			if (existing) existing.book_count += 1;
			else
				authors.set(name, {
					id: routeId(name),
					name,
					sortable_name: name,
					book_count: 1,
				});
		}
	}
	const tags = namedFacets(files.flatMap(({ tags }) => [...new Set(tags)]));
	const publishers = namedFacets(
		files.flatMap(({ publisher }) => (publisher === null ? [] : [publisher])),
	);
	const books = new Map<string, FolderBook>();
	const publisherForBook = new Map<string, string>();
	for (const file of files) {
		const id = routeId(file.path);
		const authorList = [...new Set(file.authorNames)].flatMap((name) => {
			const author = authors.get(name);
			return author ? [author] : [];
		});
		books.set(id, {
			id,
			uuid: null,
			title: file.title,
			sortable_title: file.title,
			author_list: authorList,
			contributorCredits: (
				file.credits ??
				file.authorNames.map((name): [string, string] => [name, "aut"])
			)
				.flatMap(([name, role]) => {
					const label = ROLE_LABELS.get(role);
					return label === undefined ? [] : [`${name} (${label})`];
				})
				.join(", "),
			tag_list: [...new Set(file.tags)],
			file_list: [
				{ Local: { path: file.path, mime_type: formatMimeType(file.path) } },
			],
			cover_image: file.coverUrl
				? { kind: "Local", url: file.coverUrl, local_path: null }
				: null,
			identifier_list: [],
			description: null,
			is_read: false,
			series: null,
			series_index: null,
			language_list: file.language ? [file.language] : [],
			added_at: file.modifiedAt ?? epoch,
		});
		if (file.publisher !== null) publisherForBook.set(id, file.publisher);
	}
	return { entries, authors, tags, publishers, books, publisherForBook };
};

const titleOrder = (a: LibraryBook, b: LibraryBook) =>
	collator.compare(a.title, b.title);
const authorOrder = (a: LibraryBook, b: LibraryBook) =>
	collator.compare(
		a.author_list[0]?.sortable_name ?? "",
		b.author_list[0]?.sortable_name ?? "",
	);
const addedOrder = (a: LibraryBook, b: LibraryBook) =>
	Date.parse(a.added_at) - Date.parse(b.added_at);
const bookOrder: Record<
	BookSortOrder,
	(a: LibraryBook, b: LibraryBook) => number
> = {
	TitleAsc: titleOrder,
	TitleDesc: (a, b) => titleOrder(b, a),
	AuthorAsc: (a, b) => authorOrder(a, b) || titleOrder(a, b),
	AuthorDesc: (a, b) => authorOrder(b, a) || titleOrder(a, b),
	AddedAsc: addedOrder,
	AddedDesc: (a, b) => addedOrder(b, a),
};

const querySnapshot = (
	snapshot: ReturnType<typeof folderSnapshot>,
	query: LibraryBookQuery,
) => {
	const tag =
		query.tag_id === null ? undefined : snapshot.tags.get(query.tag_id)?.name;
	const publisher =
		query.publisher_id === null
			? undefined
			: snapshot.publishers.get(query.publisher_id)?.name;
	if (
		query.series_id !== null ||
		(query.tag_id !== null && tag === undefined) ||
		(query.publisher_id !== null && publisher === undefined)
	)
		return { items: [], total: 0 };

	const text = query.text?.trim().toLowerCase() ?? "";
	const books = [...snapshot.books.values()].filter(
		(book) =>
			(text.length === 0 ||
				book.title.toLowerCase().includes(text) ||
				book.author_list.some(({ name }) =>
					name.toLowerCase().includes(text),
				)) &&
			(query.author_id === null ||
				book.author_list.some(({ id }) => id === query.author_id)) &&
			(tag === undefined || book.tag_list.includes(tag)) &&
			(publisher === undefined ||
				snapshot.publisherForBook.get(book.id) === publisher),
	);
	if (query.limit === 0) return { items: [], total: books.length };

	const compare = bookOrder[query.sort];
	books.sort((a, b) => compare(a, b) || a.id.localeCompare(b.id));
	const end = query.limit === null ? undefined : query.offset + query.limit;
	return { items: books.slice(query.offset, end), total: books.length };
};

const sameEntries = (
	entries: Map<string, FolderEpub>,
	fresh: FolderEpub[],
): boolean =>
	entries.size === fresh.length &&
	fresh.every((file) => {
		const previous = entries.get(file.path);
		return (
			previous?.revision === file.revision &&
			previous.coverUrl === file.coverUrl
		);
	});

const readOnly = async (): Promise<never> => {
	throw new Error("This EPUB folder is read-only in Spectre.");
};
const empty = async (): Promise<[]> => [];

export const createEpubFolderLibrary = async (
	scan: () => Promise<FolderEpub[]>,
	initial?: FolderEpub[],
): Promise<Library> => {
	let snapshot = folderSnapshot(initial ?? (await scan()));
	let refreshing: Promise<boolean> | undefined;
	return {
		readOnly: true,
		bookDeletion: BookDeletion.trash,
		refreshFolder: () => {
			refreshing ??= scan()
				.then((fresh) => {
					if (sameEntries(snapshot.entries, fresh)) return false;
					snapshot = folderSnapshot(fresh);
					return true;
				})
				.finally(() => {
					refreshing = undefined;
				});
			return refreshing;
		},
		listCustomColumns: empty,
		getCustomValuesForBook: empty,
		setCustomValue: readOnly,
		addBookGenres: readOnly,
		setBookCoverFromMetadata: readOnly,
		setBookCoverFromFile: readOnly,
		createAuthors: readOnly,
		queryBooks: async (query) => querySnapshot(snapshot, query),
		getBook: async (id) => {
			const book = snapshot.books.get(id);
			if (!book) throw new Error("This book is no longer in the EPUB folder.");
			return book;
		},
		ensureCoverThumbnails: empty,
		listCoverThumbnails: empty,
		warmCoverThumbnails: empty,
		listAuthors: async () => [...snapshot.authors.values()].sort(compareNames),
		listSeries: empty,
		listTags: async () => [...snapshot.tags.values()].sort(compareNames),
		listPublishers: async () =>
			[...snapshot.publishers.values()].sort(compareNames),
		sendToDevice: readOnly,
		updateBook: readOnly,
		updateAuthor: readOnly,
		deleteAuthor: readOnly,
		deleteBooks: readOnly,
		deleteBookIdentifier: readOnly,
		upsertBookIdentifier: readOnly,
		getCoverPathForBook: () => undefined,
		getCoverUrlForBook: (id) => snapshot.books.get(id)?.cover_image?.url,
		getDefaultFilePathForBook: (id) => {
			const book = snapshot.books.get(id);
			return book ? (primaryLocalPath(book) ?? undefined) : undefined;
		},
	};
};
