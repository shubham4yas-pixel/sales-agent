import { PageSkeleton } from "@/components/ui/Skeletons";

export default function AppLoading() {
  return <PageSkeleton cards={3} rows={4} />;
}
