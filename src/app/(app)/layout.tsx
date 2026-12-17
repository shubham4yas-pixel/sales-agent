import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ShellSkeleton } from "@/components/ui/Skeletons";
import { getAppContext } from "@/lib/data/context";

async function AuthenticatedAppLoader({ children }: { children: ReactNode }) {
  const context = await getAppContext();
  return <AppShell context={context}>{children}</AppShell>;
}

export default function AppGroupLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <AuthenticatedAppLoader>{children}</AuthenticatedAppLoader>
    </Suspense>
  );
}
