import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import * as Dialog from "@radix-ui/react-alert-dialog";
import { Button, TextInput } from "@/components/ui";
import { useLibrarySelection } from "@/lib/hooks/use-library-selection";
import type { SidebarViewModel } from "@/lib/hooks/use-sidebar-model";
import type { ContextMenuTarget } from "@/lib/hooks/use-context-menu";
import type { Option } from "@/lib/option";
import { libraryCatalog } from "@/lib/services/library-catalog";
import {
	addEpubFolder,
	createLibrary,
	renameLibrary,
	setActiveLibrary,
} from "@/stores/settings/actions";
import { useSettings } from "@/stores/settings/store";
import styles from "./Sidebar.module.css";
import modal from "./AddLibraryDialog.module.css";

const sections = [
	["/", "All Books"],
	["/authors", "Authors"],
	["/series", "Series"],
	["/tags", "Tags"],
	["/publishers", "Publishers"],
] as const;
export function LibraryTree({
	menu,
	view,
}: {
	menu: Option<ContextMenuTarget>;
	view: SidebarViewModel;
}) {
	const { libraries, activeLibrary, switchTo } = useLibrarySelection();
	const navigate = useNavigate();
	const [expanded, setExpanded] = useState<Record<string, boolean>>({});
	const [visible, setVisible] = useState(true);
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const [path, setPath] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	async function add() {
		setBusy(true);
		setError("");
		try {
			const directory = path.trim();
			if (libraries.some((lib) => lib.absolutePath === directory))
				throw new Error("This directory is already in Libraries.");
			const calibre = await libraryCatalog.isValid(directory);
			if (!calibre && !(await libraryCatalog.isValid(directory, "epub-folder")))
				throw new Error("Choose an existing library directory.");
			const id = await (calibre
				? createLibrary(directory)
				: addEpubFolder(directory));
			await renameLibrary(id, name.trim());
			await setActiveLibrary(id);
			view.onAllBooks();
			await navigate({ to: "/", search: {} });
			setOpen(false);
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<>
			<div className={styles.treeHeading}>
				<button
					aria-expanded={visible}
					className={styles.headingButton}
					onClick={() => setVisible(!visible)}
				>
					Libraries <span aria-hidden="true" className={styles.chevron} />
				</button>
				<button
					aria-label="Add Library"
					className={styles.headingButton}
					onClick={() => {
						setName("");
						setPath("");
						setError("");
						setOpen(true);
					}}
				>
					＋
				</button>
			</div>
			{visible &&
				libraries.map((lib) => {
					const active = lib.id === activeLibrary?.id;
					const shown = expanded[lib.id] ?? active;
					return (
						<div key={lib.id}>
							<button
								className={styles.treeRow}
								aria-expanded={shown}
								title={lib.absolutePath}
								{...(active && menu.isSome ? menu.value : {})}
								onClick={() =>
									setExpanded((old) => ({ ...old, [lib.id]: !shown }))
								}
							>
								<span aria-hidden="true" className={styles.chevron} />
								<span className={styles.shelfName}>{lib.displayName}</span>
							</button>
							{shown && (
								<div className={styles.treeChildren}>
									{sections.map(([to, label]) => (
										<button
											key={to}
											className={styles.navLink + " " + styles.shelfNavLink}
											data-active={
												(active &&
													(to === "/"
														? view.isAllBooksActive
														: view.currentPathname === to)) ||
												undefined
											}
											onClick={async () => {
												await switchTo(lib.id);
												if (useSettings.getState().activeLibraryId !== lib.id)
													return;
												if (to === "/") view.onAllBooks();
												await navigate({ to, search: {} });
											}}
										>
											{label}
										</button>
									))}
								</div>
							)}
						</div>
					);
				})}
			<Dialog.Root
				open={open}
				onOpenChange={(v) => {
					if (!busy) setOpen(v);
				}}
			>
				<Dialog.Portal>
					<Dialog.Overlay className={modal.overlay} />
					<Dialog.Content
						className={modal.content}
						aria-describedby={undefined}
					>
						<Dialog.Title>Add Library</Dialog.Title>
						<form
							className={styles.libraryForm}
							onSubmit={(e) => {
								e.preventDefault();
								void add();
							}}
						>
							<TextInput
								required
								label="Library name"
								value={name}
								onChange={(e) => setName(e.target.value)}
							/>
							<TextInput
								required
								label="Directory path"
								value={path}
								onChange={(e) => setPath(e.target.value)}
							/>
							{error && <p role="alert">{error}</p>}
							<div>
								<Button
									type="button"
									disabled={busy}
									onClick={() => setOpen(false)}
								>
									Cancel
								</Button>{" "}
								<Button
									type="submit"
									disabled={busy || !name.trim() || !path.trim()}
								>
									Add Library
								</Button>
							</div>
						</form>
					</Dialog.Content>
				</Dialog.Portal>
			</Dialog.Root>
		</>
	);
}
