import type { LibraryBook } from "@/bindings";
import { formatIsbn, toIsbn13 } from "@/lib/isbn";

export interface GoodreadsBook {
	id: string;
	title: string;
	author: string;
	isbns: string[];
}

interface GoodreadsExport {
	books: GoodreadsBook[];
	readByYear: Record<number, number>;
}

const csvRows = function* (source: string): Generator<string[], void> {
	const csv = source.replace(/^\uFEFF/, "");
	const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/y;
	let row: string[] = [];
	while (field.lastIndex < csv.length || row.length > 0) {
		const cell = field.exec(csv);
		if (!cell) throw new Error("This CSV has an invalid quoted field.");
		const [, quoted, plain, delimiter] = cell;
		row.push(quoted?.replace(/""/g, '"') ?? plain ?? "");
		if (delimiter !== ",") {
			if (row.some((value) => value.trim() !== "")) yield row;
			row = [];
		}
	}
};

const readYear = (raw: string): number | undefined => {
	const date = raw.trim().replaceAll("/", "-");
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
	const parsed = new Date(`${date}T00:00:00Z`);
	if (Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(date))
		return undefined;
	return parsed.getUTCFullYear();
};

const canonicalIsbn = (value: string) => {
	const isbn = formatIsbn(value.trim().replace(/^="([^"]*)"$/, "$1"));
	return isbn ? toIsbn13(isbn) : undefined;
};

export const parseGoodreadsExport = (csv: string): GoodreadsExport => {
	const rows = csvRows(csv);
	const headers = rows.next().value || [];
	const id = headers.indexOf("Book Id");
	const title = headers.indexOf("Title");
	const author = headers.indexOf("Author");
	const shelf = headers.indexOf("Exclusive Shelf");
	const date = headers.indexOf("Date Read");
	if ([id, title, author, shelf, date].includes(-1)) {
		throw new Error("Choose a Goodreads library export CSV.");
	}
	const isbnColumns = [headers.indexOf("ISBN"), headers.indexOf("ISBN13")];
	const books = new Map<string, GoodreadsBook>();
	const readByYear = new Map<number, Set<string>>();
	for (const row of rows) {
		if (row.length !== headers.length)
			throw new Error("This CSV has a row with missing or extra columns.");
		if (row[shelf]?.trim().toLowerCase() !== "read") continue;
		const bookId = row[id]?.trim() ?? "";
		const bookTitle = row[title]?.trim() ?? "";
		if (!/^\d+$/.test(bookId) || !bookTitle)
			throw new Error("A read book is missing its Goodreads ID or title.");
		if (!books.has(bookId)) {
			const isbns = isbnColumns
				.map((column) => canonicalIsbn(row[column] ?? ""))
				.filter((isbn) => isbn !== undefined);
			books.set(bookId, {
				id: bookId,
				title: bookTitle,
				author: row[author]?.trim() ?? "",
				isbns: [...new Set(isbns)],
			});
		}
		const year = readYear(row[date] ?? "");
		if (year !== undefined) {
			const ids = readByYear.get(year) ?? new Set<string>();
			ids.add(bookId);
			readByYear.set(year, ids);
		}
	}
	return {
		books: [...books.values()],
		readByYear: Object.fromEntries(
			[...readByYear].map(([year, ids]) => [year, ids.size]),
		),
	};
};

interface LocalBook
	extends Pick<LibraryBook, "id" | "title" | "is_read" | "identifier_list"> {
	author_list: readonly { name: string }[];
}

export type GoodreadsMatch = { book: GoodreadsBook } & (
	| { status: "matched"; local: Pick<LocalBook, "id" | "title" | "is_read"> }
	| { status: "ambiguous" | "unmatched"; local?: undefined }
);

const titleAuthorKey = (title: string, author: string) =>
	`title:${JSON.stringify(
		[title, author].map((value) =>
			value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase(),
		),
	)}`;

export const matchGoodreadsBooks = (
	books: readonly GoodreadsBook[],
	library: readonly LocalBook[],
): GoodreadsMatch[] => {
	const index = new Map<string, Map<string, LocalBook>>();
	for (const book of library) {
		const keys = book.author_list.map(({ name }) =>
			titleAuthorKey(book.title, name),
		);
		for (const { label, value } of book.identifier_list) {
			switch (label.toLowerCase()) {
				case "goodreads":
					keys.push(`goodreads:${value.trim()}`);
					break;
				case "isbn": {
					const isbn = canonicalIsbn(value);
					if (isbn) keys.push(`isbn:${isbn}`);
					break;
				}
			}
		}
		for (const key of keys) {
			const matches = index.get(key) ?? new Map<string, LocalBook>();
			matches.set(book.id, book);
			index.set(key, matches);
		}
	}
	return books.map((book) => {
		const editions = new Map(
			book.isbns.flatMap((isbn) => [...(index.get(`isbn:${isbn}`) ?? [])]),
		);
		const matches =
			index.get(`goodreads:${book.id}`) ??
			(editions.size > 0 ? editions : undefined) ??
			(book.author
				? index.get(titleAuthorKey(book.title, book.author))
				: undefined);
		if (!matches) return { book, status: "unmatched" };
		if (matches.size !== 1) return { book, status: "ambiguous" };
		const local = matches.values().next().value;
		return local
			? {
					book,
					status: "matched",
					local: { id: local.id, title: local.title, is_read: local.is_read },
				}
			: { book, status: "unmatched" };
	});
};
