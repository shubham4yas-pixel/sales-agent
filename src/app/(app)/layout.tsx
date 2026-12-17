import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { ShellSkeleton } from "@/components/ui/Skeletons";
import { getAppContext } from "@/lib/data/context";

async function AuthenticatedAppLoader({ children }: { children: ReactNode }) {
  const context = await getAppContext();
  const authorized = context.access.ok && !context.schemaError;
  return (
    <AppShell context={context}>
      {authorized ? children : null}
    </AppShell>
  );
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
