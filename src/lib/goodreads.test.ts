import { expect, test } from "vitest";
import { matchGoodreadsBooks, parseGoodreadsExport } from "./goodreads";

const headers =
	"Book Id,Title,Author,ISBN,ISBN13,Exclusive Shelf,Date Read,My Review";

test("reads the Goodreads shelf and counts each dated book once per year", () => {
	const exported = [
		`\uFEFF${headers}`,
		'1,"The Book, ""Revised""",A. Writer,"=""0141439513""",,read,2026/02/03,"Two\nlines"',
		'1,"The Book, ""Revised""",A. Writer,,,read,2026/02/03,',
		"2,Another,Other Writer,,,read,2025/12/31,",
		"3,Undated,Other Writer,,,read,2026/02/30,",
		"4,Someday,Other Writer,,,to-read,2026/01/01,",
	].join("\r\n");
	const result = parseGoodreadsExport(exported);
	expect(result.books.map((book) => book.title)).toEqual([
		'The Book, "Revised"',
		"Another",
		"Undated",
	]);
	expect(result.books[0]?.isbns).toEqual(["9780141439518"]);
	expect(result.readByYear).toEqual({ 2025: 1, 2026: 1 });
});

test("rejects unrelated CSV and an export with an incomplete quoted record", () => {
	expect(() => parseGoodreadsExport("Title,Author\nExample,Writer")).toThrow();
	expect(() => parseGoodreadsExport(`${headers}\n1,"Unfinished row`)).toThrow();
});

test("finds unique local matches by Goodreads ID, ISBN, or title and author", () => {
	const { books } = parseGoodreadsExport(
		[
			headers,
			"7,Retitled by Goodreads,Writer,,,read,,",
			"8,Another edition,Writer,0141439513,,read,,",
			"9,  Mixed Case ,WRITER,,,read,,",
			"10,Double,Writer,,,read,,",
			"11,Same title,Different writer,,,read,,",
		].join("\n"),
	);
	const book = (id: string, title: string, label = "", value = "") => ({
		id,
		title,
		is_read: id === "2",
		author_list: [{ name: "Writer" }],
		identifier_list: label ? [{ id: 1, label, value }] : [],
	});
	const matches = matchGoodreadsBooks(books, [
		book("1", "Retitled locally", "goodreads", "7"),
		book("2", "Local edition", "isbn", "978-0-14-143951-8"),
		book("3", "Mixed case"),
		book("4", "Double"),
		book("5", "Double"),
		book("6", "Same title"),
	]);
	expect(
		matches.map(({ local, book }) => [book.id, local?.id, local?.is_read]),
	).toEqual([
		["7", "1", false],
		["8", "2", true],
		["9", "3", false],
		["10", undefined, undefined],
		["11", undefined, undefined],
	]);
});
