import { Button, InlineLink, Select, TextInput } from "@/components/ui";
import { formatCount, pluralize } from "@/lib/book-count";
import type { GoodreadsMatch } from "@/lib/goodreads";
import { useGoodreads } from "@/lib/hooks/use-goodreads";
import styles from "./Goodreads.module.css";

const matchLabel = (match: GoodreadsMatch) => {
	switch (match.status) {
		case "matched":
			return match.local.is_read
				? "Finished in Citadel"
				: "Ready to mark as finished";
		case "ambiguous":
			return "Multiple local matches";
		case "unmatched":
			return "No local match";
	}
};

export const Goodreads = () => <GoodreadsView {...useGoodreads()} />;

const GoodreadsView = ({
	activeLibrary,
	canImport,
	busy,
	matches,
	pending,
	alreadyFinished,
	unmatched,
	ambiguous,
	finished,
	error,
	fileInput,
	loadExport,
	chooseExport,
	apply,
	challenge,
}: ReturnType<typeof useGoodreads>) => (
	<div className={styles.page}>
		<h1 className={styles.title}>Goodreads</h1>
		<section className={styles.section} aria-labelledby="goodreads-challenge">
			<div className={styles.row}>
				<h2 id="goodreads-challenge">Reading Challenge</h2>
				<Select
					aria-label="Challenge year"
					value={challenge.year}
					options={challenge.years}
					onChange={challenge.selectYear}
					disabled={busy !== null}
				/>
			</div>
			{challenge.read === null ? (
				<p className={styles.note}>
					Choose a Goodreads export to see how many books you finished.
				</p>
			) : (
				<div aria-live="polite" className={styles.progress}>
					<p>
						<strong>{formatCount(challenge.read)}</strong>
						{challenge.goal === undefined
							? ` ${challenge.read === 1 ? "book" : "books"} finished`
							: ` of ${pluralize(challenge.goal, "book")} finished`}
					</p>
					{challenge.goal !== undefined && (
						<progress
							aria-label={`${challenge.year} reading goal progress`}
							value={Math.min(challenge.read, challenge.goal)}
							max={challenge.goal}
						/>
					)}
				</div>
			)}
			<form className={styles.goal} onSubmit={challenge.saveGoal}>
				<div className={styles.controls}>
					<TextInput
						className={styles.goalInput}
						aria-label={`Book goal for ${challenge.year}`}
						placeholder="Book goal"
						inputMode="numeric"
						value={challenge.goalDraft}
						onChange={challenge.editGoal}
						disabled={busy !== null}
						aria-invalid={challenge.goalError !== null || undefined}
						aria-describedby="goodreads-goal-help"
					/>
					<Button
						type="submit"
						disabled={!challenge.goalChanged || busy !== null}
					>
						Save goal
					</Button>
				</div>
				<p className={styles.note} id="goodreads-goal-help">
					Counts use read dates in your latest export. Enter your Goodreads goal
					for this year.
				</p>
				{challenge.goalError && (
					<p role="alert" className={styles.error}>
						{challenge.goalError}
					</p>
				)}
			</form>
		</section>
		<section className={styles.section} aria-labelledby="goodreads-import">
			<h2 id="goodreads-import">Import finished books</h2>
			<p className={styles.note}>
				<InlineLink href="https://www.goodreads.com/review/import" isExternal>
					Export your library on Goodreads
				</InlineLink>{" "}
				and choose the downloaded CSV to match books already in{" "}
				{activeLibrary?.displayName ?? "your open library"}.
			</p>
			<div className={styles.controls}>
				<input
					ref={fileInput}
					type="file"
					accept=".csv,text/csv"
					onChange={loadExport}
					hidden
				/>
				<Button onClick={chooseExport} disabled={!canImport || busy !== null}>
					Choose Goodreads export…
				</Button>
			</div>
			{!canImport && (
				<p className={styles.note}>
					Open a writable Citadel library to import a CSV.
				</p>
			)}
			{busy === "preview" && (
				<p role="status">Matching books in your library…</p>
			)}
			{busy === "apply" && <p role="status">Marking books as finished…</p>}
			{error && (
				<p role="alert" className={styles.error}>
					{error}
				</p>
			)}
			{finished !== null && (
				<p role="status">
					{finished === 0
						? "All selected matches are already finished."
						: `Marked ${pluralize(finished, "book")} as finished.`}
				</p>
			)}
			{matches && (
				<div className={styles.results}>
					<p role="status">
						{matches.length === 0
							? "This export has no books on the Read shelf."
							: `${pluralize(pending, "book")} ready to mark as finished.`}
					</p>
					{matches.length > 0 && (
						<details className={styles.matches}>
							<summary>
								Review {pluralize(matches.length, "Goodreads book")}
							</summary>
							<p className={styles.note}>
								{formatCount(alreadyFinished)} finished in Citadel,{" "}
								{formatCount(unmatched)} without a local match,{" "}
								{formatCount(ambiguous)} with multiple matches
							</p>
							<ul>
								{matches.map((match) => (
									<li key={match.book.id} className={styles.match}>
										<div>
											<strong>{match.book.title}</strong>
											{match.book.author && (
												<div className={styles.note}>{match.book.author}</div>
											)}
										</div>
										<div className={styles.note}>
											{matchLabel(match)}
											{match.local &&
												match.local.title !== match.book.title && (
													<div>{match.local.title}</div>
												)}
										</div>
									</li>
								))}
							</ul>
						</details>
					)}
					{pending > 0 && (
						<div className={styles.controls}>
							<Button
								variant="primary"
								disabled={busy !== null || !canImport}
								onClick={apply}
							>
								Mark {pluralize(pending, "book")} as finished
							</Button>
						</div>
					)}
				</div>
			)}
		</section>
	</div>
);
