import { useState } from "react";
import { useLibraryStore } from "@/stores/library/store";

export const useLibrarySync = () => {
	const library = useLibraryStore((state) => state.library);
	const actions = useLibraryStore((state) => state.actions);
	const [syncing, setSyncing] = useState(false);
	const [message, setMessage] = useState("");
	const sync = async () => {
		if (syncing || !library?.refreshFolder) return;
		setSyncing(true);
		setMessage("");
		try {
			const changed = await library.refreshFolder();
			if (useLibraryStore.getState().library === library) {
				actions.invalidateBooks();
				setMessage(changed ? "Library synced" : "Library is up to date");
			}
		} catch (error) {
			setMessage(
				error instanceof Error ? error.message : "Couldn't sync library",
			);
		} finally {
			setSyncing(false);
		}
	};
	return { available: !!library?.refreshFolder, syncing, message, sync };
};
