"use client";
import { translateUi } from "@/lib/localization";

import { ExternalLinkIcon, GitHubIcon } from "./icons";

const DEVELOPER_NAME = "Subuh Kurniawan";
const DEVELOPER_GITHUB_URL = "https://github.com/subuh-kurniawan";
const DEVELOPER_GITHUB_HANDLE = "github.com/subuh-kurniawan";

/**
 * Compact Apple Liquid Glass card displaying application developer credit and GitHub link.
 */
export function DeveloperCard({ compact = false }: { compact?: boolean }) {
  return (
    <a
      href={DEVELOPER_GITHUB_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={`ws-dev-card ${compact ? "ws-dev-card--compact" : ""}`}
      aria-label={`Developer: ${DEVELOPER_NAME} (${DEVELOPER_GITHUB_URL})`}
      title={DEVELOPER_GITHUB_URL}
    >
      <span className="ws-dev-card__avatar" aria-hidden="true">
        {translateUi("SK")}</span>
      <span className="ws-dev-card__meta">
        <span className="ws-dev-card__top">
          <span className="ws-dev-card__name">{DEVELOPER_NAME}</span>
          <span className="ws-dev-card__role">{translateUi("Pengembang")}</span>
        </span>
        <span className="ws-dev-card__link">
          <GitHubIcon size={12} />
          <span>{DEVELOPER_GITHUB_HANDLE}</span>
        </span>
      </span>
      <span className="ws-dev-card__ext" aria-hidden="true">
        <ExternalLinkIcon size={13} />
      </span>
    </a>
  );
}
