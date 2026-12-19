import { getSalesAgentWhatsAppConfig } from "@/lib/config/env";

export interface WhatsAppComplianceCheck {
  allowed: boolean;
  configured: boolean;
  blockers: string[];
}

/**
 * WhatsApp Business Platform compliance gate.
 * Cold unsolicited WhatsApp outreach is permanently disallowed.
 * Messages require explicit opt-in consent, an approved template name, and configured Cloud API credentials.
 */
export function evaluateWhatsAppSendCompliance(input: {
  consentVerified: boolean;
  templateName: string | null | undefined;
  recipientPhone: string | null | undefined;
  configOverride?: { configured: boolean };
}): WhatsAppComplianceCheck {
  const configured = input.configOverride
    ? input.configOverride.configured
    : getSalesAgentWhatsAppConfig().configured;

  const blockers: string[] = [];
  if (!configured) {
    blockers.push("WhatsApp Business Cloud API credentials are not configured.");
  }
  if (!input.consentVerified) {
    blockers.push("Explicit recipient opt-in consent is required before sending WhatsApp messages.");
  }
  if (!input.templateName?.trim()) {
    blockers.push("An approved WhatsApp Business message template name is required for business-initiated messages.");
  }
  const digits = (input.recipientPhone ?? "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) {
    blockers.push("A valid E.164 recipient phone number is required.");
  }

  return {
    allowed: blockers.length === 0,
    configured,
    blockers,
  };
}
