import { useEffect } from "react";
import { useLibraryStore } from "@/stores/library/store";
import { useSettings } from "@/stores/settings/store";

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

};
