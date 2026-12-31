// SPDX-License-Identifier: Apache-2.0
/**
 * Third-party measurement / viewability verification (IAS, DoubleVerify, MOAT,
 * …). Vendors are injected into served creatives as an Open Measurement (OMID)
 * `<AdVerifications>` node in VAST for video, and as script/pixel tags for
 * display. This is the markup contract; the vendor JS does the measurement.
 */

export interface VerificationVendor {
  /** Vendor key (the OMID `vendor` attribute), e.g. "iasPET.1" or "doubleverify.com". */
  vendor: string;
  /** The (OMID-compliant) JavaScript resource URL. */
  scriptUrl: string;
  /** Opaque verification parameters passed to the vendor script. */
  parameters?: string;
  /** Whether measurement can proceed without the browser executing the script. */
  browserOptional?: boolean;
}

function escapeXmlAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

/**
 * Renders a VAST `<AdVerifications>` block (VAST 4.x / OMID). Returns "" for an
 * empty vendor list so callers can unconditionally inject it.
 */
export function renderAdVerifications(vendors: readonly VerificationVendor[]): string {
  if (vendors.length === 0) return "";
  const entries = vendors
    .map((vendor) => {
      const params = vendor.parameters
        ? `\n            <VerificationParameters><![CDATA[${vendor.parameters}]]></VerificationParameters>`
        : "";
      return `        <Verification vendor="${escapeXmlAttr(vendor.vendor)}">
          <JavaScriptResource apiFramework="omid" browserOptional="${vendor.browserOptional ? "true" : "false"}"><![CDATA[${vendor.scriptUrl}]]></JavaScriptResource>${params}
        </Verification>`;
    })
    .join("\n");
  return `      <AdVerifications>\n${entries}\n      </AdVerifications>`;
}

/**
 * Renders display verification tags: a `<script>` per vendor (with the
 * parameters on a data attribute). Inject into the served display markup.
 */
export function renderDisplayVerification(vendors: readonly VerificationVendor[]): string {
  return vendors
    .map((vendor) => {
      const data = vendor.parameters ? ` data-params="${escapeXmlAttr(vendor.parameters)}"` : "";
      return `<script src="${escapeXmlAttr(vendor.scriptUrl)}" type="text/javascript" data-vendor="${escapeXmlAttr(vendor.vendor)}"${data} async></script>`;
    })
    .join("");
}

/** Parses verification vendors from a JSON env var (e.g. ZENAD_VERIFICATION_VENDORS). */
export function parseVendorsEnv(raw: string | undefined): VerificationVendor[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is VerificationVendor =>
        typeof (entry as VerificationVendor)?.vendor === "string" &&
        typeof (entry as VerificationVendor)?.scriptUrl === "string"
    );
  } catch {
    return [];
  }
}
