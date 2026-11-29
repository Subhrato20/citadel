import type { ChangeEvent, FormEvent } from "react";
import { useRef, useState } from "react";
import type { GoodreadsMatch } from "@/lib/goodreads";
import { parseGoodreadsExport } from "@/lib/goodreads";
import { useLibrarySelection } from "@/lib/hooks/use-library-selection";
import type { Library } from "@/lib/services/library";
import { useLibraryActions, useLibraryStore } from "@/stores/library/store";
import { useSettings } from "@/stores/settings/store";

type GoodreadsImport = { library: Library } & (
	| { matches: GoodreadsMatch[]; finished?: never }
	| { matches?: never; finished: number }
);

const messageFor = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

export const useGoodreads = () => {
	const library = useLibraryStore((state) => state.library);
	const { activeLibrary } = useLibrarySelection();
	const { previewGoodreadsImport, finishGoodreadsBooks } = useLibraryActions();
	const challenge = useSettings((state) => state.goodreadsChallenge);
	const { readByYear, goals } = challenge;
	const currentYear = new Date().getFullYear();
	const [year, setYear] = useState(currentYear);
	const [goalDraft, setGoalDraft] = useState<string | null>(null);
	const [goalError, setGoalError] = useState<string | null>(null);
	const [importResult, setImportResult] = useState<GoodreadsImport | null>(
		null,
	);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<"preview" | "apply" | "goal" | null>(null);
	const busyRef = useRef(false);
	const fileInput = useRef<HTMLInputElement>(null);
	const years = [
		...new Set([
			currentYear,
			...Object.keys(readByYear ?? {}).map(Number),
			...Object.keys(goals).map(Number),
		]),
	].sort((a, b) => b - a);
	const selectedYear = years.includes(year) ? year : currentYear;
	const currentImport = importResult?.library === library ? importResult : null;
	const matches = currentImport?.matches ?? null;
	const pendingIds = new Set<string>();
	const alreadyFinished = new Set<string>();
	let unmatched = 0;
	let ambiguous = 0;
	for (const match of matches ?? []) {
		switch (match.status) {
			case "matched":
				(match.local.is_read ? alreadyFinished : pendingIds).add(
					match.local.id,
				);
				break;
			case "unmatched":
				unmatched += 1;
				break;
			case "ambiguous":
				ambiguous += 1;
				break;
		}
	}

	const loadExport = async (event: ChangeEvent<HTMLInputElement>) => {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = "";
		if (!file || !library || busyRef.current) return;
		busyRef.current = true;
		setBusy("preview");
		setError(null);
		setImportResult(null);
		try {
			const exported = parseGoodreadsExport(await file.text());
			const matches = await previewGoodreadsImport(library, exported.books);
			const { goodreadsChallenge, setGoodreadsChallenge } =
				useSettings.getState();
			await setGoodreadsChallenge({
				...goodreadsChallenge,
				readByYear: exported.readByYear,
			});
			setImportResult({ library, matches });
		} catch (error) {
			setError(messageFor(error));
		} finally {
			busyRef.current = false;
			setBusy(null);
		}
	};

	const apply = async () => {
		if (
			!library ||
			library.readOnly ||
			!matches ||
			pendingIds.size === 0 ||
			busyRef.current
		)
			return;
		busyRef.current = true;
		setBusy("apply");
		setError(null);
		try {
			const changed = await finishGoodreadsBooks(library, [...pendingIds]);
			setImportResult({ library, finished: changed });
		} catch (error) {
			setImportResult(null);
			setError(
				`${messageFor(error)} Choose the export again to refresh the matches.`,
			);
		} finally {
			busyRef.current = false;
			setBusy(null);
		}
	};

	const selectYear = (value: string) => {
		setYear(Number(value));
		setGoalDraft(null);
		setGoalError(null);
	};

	const saveGoal = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (goalDraft === null || busyRef.current) return;
		const draft = goalDraft.trim();
		const goal = Number(draft);
		if (
			draft &&
			(!/^\d+$/.test(draft) || !Number.isSafeInteger(goal) || goal < 1)
		) {
			setGoalError(
				"Enter a whole number of books, or clear the field to remove the goal.",
			);
			return;
		}
		busyRef.current = true;
		setBusy("goal");
		setGoalError(null);
		try {
			const { goodreadsChallenge, setGoodreadsChallenge } =
				useSettings.getState();
			const nextGoals = { ...goodreadsChallenge.goals };
			if (draft) nextGoals[selectedYear] = goal;
			else delete nextGoals[selectedYear];
			await setGoodreadsChallenge({ ...goodreadsChallenge, goals: nextGoals });
			setGoalDraft(null);
		} catch (error) {
			setGoalError(messageFor(error));
		} finally {
			busyRef.current = false;
			setBusy(null);
		}
	};

	return {
		activeLibrary,
		canImport: library?.readOnly === false,
		busy,
		matches,
		pending: pendingIds.size,
		alreadyFinished: alreadyFinished.size,
		unmatched,
		ambiguous,
		finished: currentImport?.finished ?? null,
		error,
		fileInput,
		loadExport,
		chooseExport: () => fileInput.current?.click(),
		apply,
		challenge: {
			year: String(selectedYear),
			years: years.map((year) => ({
				label: String(year),
				value: String(year),
			})),
			read: readByYear === null ? null : (readByYear[selectedYear] ?? 0),
			goal: goals[selectedYear],
			goalDraft: goalDraft ?? String(goals[selectedYear] ?? ""),
			goalChanged:
				goalDraft !== null && goalDraft !== String(goals[selectedYear] ?? ""),
			goalError,
			selectYear,
			editGoal: (event: ChangeEvent<HTMLInputElement>) => {
				setGoalDraft(event.currentTarget.value);
				setGoalError(null);
			},
			saveGoal,
		},
	};
};
