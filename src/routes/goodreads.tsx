import { createFileRoute, Navigate } from "@tanstack/react-router";
import { Goodreads } from "@/components/pages/Goodreads";
import { usePlatform } from "@/lib/platform/context";

const GoodreadsRoute = () => {
	const { capabilities } = usePlatform();
	return capabilities.supportsNativeWindows ? (
		<Goodreads />
	) : (
		<Navigate to="/" replace />
	);
};

export const Route = createFileRoute("/goodreads")({
	component: GoodreadsRoute,
});
