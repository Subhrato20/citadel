import { useEffect } from "react";
import { LibraryState, useLibraryStore } from "@/stores/library/store";
import { useSettings } from "@/stores/settings/store";

const FOLDER_REFRESH_MS = 3000;

/**
 * Initializes the library store when the active library path changes.
 * This hook should be called once at the app root level.
 */
export const useInitializeLibraryStore = () => {
	const activeLibrary = useSettings((state) =>
		state.libraryPaths.find((entry) => entry.id === state.activeLibraryId),
	);
	const libraryPath = activeLibrary?.absolutePath;
	const libraryType = activeLibrary?.kind ?? "calibre";
	const actions = useLibraryStore((state) => state.actions);
	const shownLibrary = useLibraryStore((state) =>
		state.libraryState === LibraryState.ready &&
		state.confirmedLibraryPath === libraryPath
			? state.library
			: null,
	);

	useEffect(() => {
		if (libraryPath !== undefined) {
			void actions.initialize({
				connectionType: "local",
				libraryPath,
				libraryType,
			});
		} else {
			actions.reset();
		}
	}, [libraryPath, libraryType, actions]);

	useEffect(() => {
		const refresh = shownLibrary?.refreshFolder;
		if (!refresh) return;
		let stopped = false;
		let timeout: ReturnType<typeof setTimeout>;
		const sync = async () => {
			try {
				const changed = await refresh();
				if (!stopped && changed) actions.invalidateBooks();
			} catch {
				// A disconnected folder keeps its last snapshot and retries.
			}
			if (!stopped) timeout = setTimeout(sync, FOLDER_REFRESH_MS);
		};
		timeout = setTimeout(sync, FOLDER_REFRESH_MS);
		return () => {
			stopped = true;
			clearTimeout(timeout);
		};
	}, [shownLibrary, actions]);
};
