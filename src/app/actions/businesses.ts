"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import {
  ACTIVE_BUSINESS_COOKIE,
  ACTIVE_CAMPAIGN_COOKIE,
  getClearedCookieOptions,
  getContextCookieOptions,
} from "@/lib/auth/constants";
import {
  slugifyBusinessName,
  UUID_REGEX,
  VALID_BUSINESS_STATUSES,
  validateBusinessInput,
  type BusinessInputPayload,
} from "@/lib/data/businesses";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { SalesBusinessRecord, SalesBusinessStatus } from "@/types/database";

export interface BusinessActionResult {
  ok: boolean;
  message: string;
  business?: SalesBusinessRecord;
}

export async function performCreateBusiness(
  rawInput: Record<string, unknown>,
  deps: {
    verifyAdmin: () => Promise<{ ok: boolean; userId?: string; message: string }>;
    insertBusiness: (
      payload: BusinessInputPayload & { slug: string; created_by: string | null },
    ) => Promise<{ data: SalesBusinessRecord | null; error: string | null }>;
    activateBusiness?: (businessId: string) => Promise<void>;
    revalidate?: (path?: string) => void;
  },
): Promise<BusinessActionResult> {
  const auth = await deps.verifyAdmin();
  if (!auth.ok) {
    return { ok: false, message: auth.message };
  }

  const parsed = validateBusinessInput(rawInput);
  if (!parsed.ok) {
    return { ok: false, message: parsed.message };
  }

  const uniqueSuffix = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const slug = `${slugifyBusinessName(parsed.data.name)}-${uniqueSuffix}`;

  const { data, error } = await deps.insertBusiness({
    ...parsed.data,
    slug,
    created_by: auth.userId ?? null,
  });

  if (error || !data) {
    if (error) {
      console.error("[actions/businesses] Create failed:", error);
    }
    return {
      ok: false,
      message: "Unable to create business profile. Please try again.",
    };
  }

  if (deps.activateBusiness) {
    await deps.activateBusiness(data.id);
  }
  deps.revalidate?.();

  return {
    ok: true,
    message: `Business profile "${data.name}" created and set active.`,
    business: data,
  };
}

export async function createBusinessAction(
  rawInput: Record<string, unknown>,
): Promise<BusinessActionResult> {
  const supabase = await createServerSupabaseClient();
  const cookieStore = await cookies();

  return performCreateBusiness(rawInput, {
    verifyAdmin: async () => {
      const check = await verifySalesAgentAdminAccess();
      return check.ok
        ? { ok: true, userId: check.user.id, message: "ok" }
        : { ok: false, message: check.message };
    },
    insertBusiness: async (payload) => {
      const { data, error } = await supabase
        .from("sales_businesses")
        .insert(payload)
        .select("*")
        .single();
      return {
        data: (data as SalesBusinessRecord | null) ?? null,
        error: error ? error.message : null,
      };
    },
    activateBusiness: async (businessId) => {
      cookieStore.set(
        ACTIVE_BUSINESS_COOKIE,
        businessId,
        getContextCookieOptions(),
      );
      cookieStore.set(ACTIVE_CAMPAIGN_COOKIE, "", getClearedCookieOptions());
    },
    revalidate: () => {
      revalidatePath("/", "layout");
      revalidatePath("/businesses");
      revalidatePath("/dashboard");
    },
  });
}

export async function updateBusinessAction(
  businessId: unknown,
  rawInput: Record<string, unknown>,
): Promise<BusinessActionResult> {
  if (typeof businessId !== "string" || !UUID_REGEX.test(businessId.trim())) {
    return { ok: false, message: "Invalid business identifier." };
  }

  const check = await verifySalesAgentAdminAccess();
  if (!check.ok) {
    return { ok: false, message: check.message };
  }

  const parsed = validateBusinessInput(rawInput);
  if (!parsed.ok) {
    return { ok: false, message: parsed.message };
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("sales_businesses")
    .update(parsed.data)
    .eq("id", businessId.trim())
    .select("*")
    .maybeSingle();

  if (error || !data) {
    if (error) {
      console.error("[actions/businesses] Update failed:", error.message);
    }
    return {
      ok: false,
      message: error
        ? "Unable to save business profile. Please try again."
        : "Business profile not found.",
    };
  }

  revalidatePath("/", "layout");
  revalidatePath("/businesses");
  revalidatePath(`/businesses/${businessId.trim()}`);
  revalidatePath("/dashboard");

  return {
    ok: true,
    message: "Business profile saved.",
    business: data as SalesBusinessRecord,
  };
}

export async function updateBusinessStatusAction(
  businessId: unknown,
  status: unknown,
): Promise<BusinessActionResult> {
  if (typeof businessId !== "string" || !UUID_REGEX.test(businessId.trim())) {
    return { ok: false, message: "Invalid business identifier." };
  }
  if (
    typeof status !== "string" ||
    !VALID_BUSINESS_STATUSES.has(status as SalesBusinessStatus)
  ) {
    return { ok: false, message: "Invalid business status." };
  }

  const check = await verifySalesAgentAdminAccess();
  if (!check.ok) {
    return { ok: false, message: check.message };
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("sales_businesses")
    .update({ status: status as SalesBusinessStatus })
    .eq("id", businessId.trim())
    .select("*")
    .maybeSingle();

  if (error || !data) {
    if (error) {
      console.error("[actions/businesses] Status update failed:", error.message);
    }
    return {
      ok: false,
      message: "Unable to update business status. Please try again.",
    };
  }

  revalidatePath("/", "layout");
  revalidatePath("/businesses");
  revalidatePath(`/businesses/${businessId.trim()}`);

  return {
    ok: true,
    message: `Business status updated to ${status}.`,
    business: data as SalesBusinessRecord,
  };
}
