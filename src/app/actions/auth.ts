"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  ACTIVE_BUSINESS_COOKIE,
  ACTIVE_CAMPAIGN_COOKIE,
  getClearedCookieOptions,
} from "@/lib/auth/constants";
import { createServerSupabaseClient } from "@/lib/supabase/server";

/**
 * Clears active business and campaign cookies on sign-in transitions
 * so prior workspace context never carries over cleanly across logins.
 */
export async function clearContextCookiesAction(): Promise<void> {
  const cookieStore = await cookies();
  const cleared = getClearedCookieOptions();
  cookieStore.set(ACTIVE_BUSINESS_COOKIE, "", cleared);
  cookieStore.set(ACTIVE_CAMPAIGN_COOKIE, "", cleared);
}

/**
 * Signs out the current browser session (`scope: "local"`) and clears context cookies.
 */
export async function signOutAction(): Promise<void> {
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) {
    console.error("[actions/auth] Sign-out warning:", error.message);
  }

  await clearContextCookiesAction();
  redirect("/login");
}
