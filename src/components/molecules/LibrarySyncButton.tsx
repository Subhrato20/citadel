import { useLibrarySync } from "@/lib/hooks/use-library-sync";
import styles from "../organisms/Sidebar.module.css";

export const LibrarySyncButton = () => {
	const { available, syncing, message, sync } = useLibrarySync();
	if (!available) return null;
	return (
		<div className={styles.syncLibrary}>
			<button
				type="button"
				className={styles.navLink + " " + styles.shelfNavLink}
				disabled={syncing}
				onClick={() => void sync()}
			>
				{syncing ? "Syncing…" : "Sync"}
			</button>
			{message && <small role="status">{message}</small>}
		</div>
	);
};
