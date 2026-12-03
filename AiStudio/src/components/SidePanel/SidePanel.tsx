import React, { useEffect, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Monitor,
  RotateCw,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import type { ArtifactVersionInfo, GeneratedAttachment } from "../../types";
import { apiService } from "../../services/api";
import { triggerSafeDownload } from "../../utils/download";
import "./SidePanel.css";

export interface SidePanelProps {
  attachment: GeneratedAttachment | null;
  onClose: () => void;
  onVersionRestored?: (attachment: GeneratedAttachment) => void;
}

type DeviceWidth = "100%" | "768px" | "390px";
type PanelTab = "preview" | "code";

/**
 * Reusable right-hand preview panel for HTML prototypes (`<iframe sandbox="allow-scripts">`),
 * compiled PDFs, and DOCX/PPTX download cards (Section 13.5).
 */
export const SidePanel: React.FC<SidePanelProps> = ({
  attachment,
  onClose,
  onVersionRestored,
}) => {
  const [activeTab, setActiveTab] = useState<PanelTab>("preview");
  const [deviceWidth, setDeviceWidth] = useState<DeviceWidth>("100%");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [codeState, setCodeState] = useState<{ id: string; version: number; code: string } | null>(
    null,
  );
  const [versionsState, setVersionsState] = useState<{
    id: string;
    versions: ArtifactVersionInfo[];
  } | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [copied, setCopied] = useState(false);

  const attachmentId = attachment?.id;
  const attachmentVersion = attachment?.version ?? 1;

  useEffect(() => {
    if (!attachmentId) return;
    let cancelled = false;
    void fetch(`/api/artifacts/${attachmentId}/open`, { method: "POST" }).catch(() => {});
    apiService
      .getArtifactVersions(attachmentId)
      .then((res) => {
        if (!cancelled && Array.isArray(res?.versions)) {
          setVersionsState({ id: attachmentId, versions: res.versions });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [attachmentId, attachmentVersion]);

  if (!attachment) return null;

  const isHtml = attachment.kind === "html";
  const isPdf = attachment.kind === "pdf";
  const isImage = attachment.kind === "image";
  const currentVersion = attachment.version ?? 1;
  const versions = versionsState?.id === attachment.id ? versionsState.versions : [];
  const codeText =
    codeState?.id === attachment.id && codeState.version === currentVersion
      ? codeState.code
      : "";
  const loadingCode =
    isHtml &&
    activeTab === "code" &&
    (codeState?.id !== attachment.id || codeState.version !== currentVersion);
  const previewSrc =
    attachment.previewUrl || `/api/artifacts/${attachment.id}/preview`;
  const downloadHref =
    attachment.url || `/api/artifacts/${attachment.id}/download`;
  const separator = previewSrc.includes("?") ? "&" : "?";
  const frameSrc = `${previewSrc}${separator}r=${currentVersion}-${reloadNonce}`;

  const handleRestoreVersion = async (targetVersion: number) => {
    if (isRestoring || targetVersion === currentVersion) return;
    setIsRestoring(true);
    try {
      const res = await apiService.restoreArtifactVersion(attachment.id, targetVersion);
      const restoredVer = res.artifact.currentVersion;
      const updatedVersions = await apiService.getArtifactVersions(attachment.id);
      setVersionsState({ id: attachment.id, versions: updatedVersions.versions });
      setReloadNonce((n) => n + 1);
      onVersionRestored?.({
        ...attachment,
        name: res.artifact.name || attachment.name,
        size: res.artifact.size ?? attachment.size,
        version: restoredVer,
        previewUrl: `/api/artifacts/${attachment.id}/preview?v=${restoredVer}`,
        ...(isHtml ? { codeUrl: `/api/artifacts/${attachment.id}/code?v=${restoredVer}` } : {}),
      });
    } catch {
      // Non-fatal
    } finally {
      setIsRestoring(false);
    }
  };

  const handleSelectTab = async (tab: PanelTab) => {
    setActiveTab(tab);
    if (
      tab === "code" &&
      isHtml &&
      (codeState?.id !== attachment.id || codeState.version !== currentVersion)
    ) {
      const codeUrl = attachment.codeUrl || `/api/artifacts/${attachment.id}/code`;
      try {
        const res = await fetch(codeUrl);
        const data = res.ok ? await res.json() : null;
        setCodeState({
          id: attachment.id,
          version: currentVersion,
          code: data && typeof data.code === "string" ? data.code : "",
        });
      } catch {
        setCodeState({ id: attachment.id, version: currentVersion, code: "" });
      }
    }
  };

  const handleCopyCode = async () => {
    let text = codeText;
    if (!text && isHtml) {
      const codeUrl = attachment.codeUrl || `/api/artifacts/${attachment.id}/code`;
      try {
        const res = await fetch(codeUrl);
        if (res.ok) {
          const data = await res.json();
          text = data.code || "";
          setCodeState({ id: attachment.id, version: currentVersion, code: text });
        }
      } catch {
        // Non-fatal
      }
    }
    if (!text) return;
    await navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <aside className="side-preview-panel" aria-label="Artifact preview">
      <div className="side-preview-header">
        <div className="side-preview-title-group">
          <span className="side-preview-badge">{attachment.kind.toUpperCase()}</span>
          {versions.length > 1 ? (
            <select
              className="side-version-select"
              value={currentVersion}
              disabled={isRestoring}
              onChange={(e) => void handleRestoreVersion(Number(e.target.value))}
              title="Switch artifact version"
              aria-label="Artifact version"
            >
              {versions.map((v) => (
                <option key={v.id} value={v.version}>
                  v{v.version}
                  {v.changeSummary ? ` — ${v.changeSummary.slice(0, 28)}` : ""}
                </option>
              ))}
            </select>
          ) : (
            <span className="side-preview-version">v{currentVersion}</span>
          )}
          <h2 className="side-preview-title" title={attachment.name}>
            {attachment.name}
          </h2>
        </div>

        <div className="side-preview-toolbar">
          {isHtml && (
            <div className="side-preview-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "preview"}
                className={`side-tool-btn ${activeTab === "preview" ? "active" : ""}`}
                onClick={() => void handleSelectTab("preview")}
              >
                <Eye size={14} />
                <span>Preview</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "code"}
                className={`side-tool-btn ${activeTab === "code" ? "active" : ""}`}
                onClick={() => void handleSelectTab("code")}
              >
                <Code2 size={14} />
                <span>Code</span>
              </button>
            </div>
          )}

          {isHtml && activeTab === "preview" && (
            <div className="side-device-group" aria-label="Viewport width">
              <button
                type="button"
                className={`side-icon-btn ${deviceWidth === "100%" ? "active" : ""}`}
                onClick={() => setDeviceWidth("100%")}
                title="Desktop width"
                aria-label="Desktop width"
              >
                <Monitor size={14} />
              </button>
              <button
                type="button"
                className={`side-icon-btn ${deviceWidth === "768px" ? "active" : ""}`}
                onClick={() => setDeviceWidth("768px")}
                title="Tablet width (768px)"
                aria-label="Tablet width"
              >
                <Tablet size={14} />
              </button>
              <button
                type="button"
                className={`side-icon-btn ${deviceWidth === "390px" ? "active" : ""}`}
                onClick={() => setDeviceWidth("390px")}
                title="Mobile width (390px)"
                aria-label="Mobile width"
              >
                <Smartphone size={14} />
              </button>
            </div>
          )}

          {(isHtml || isPdf) && activeTab === "preview" && (
            <button
              type="button"
              className="side-icon-btn"
              onClick={() => setReloadNonce((n) => n + 1)}
              title="Reload preview"
              aria-label="Reload preview"
            >
              <RotateCw size={14} />
            </button>
          )}

          {isHtml && (
            <button
              type="button"
              className="side-icon-btn"
              onClick={() => void handleCopyCode()}
              title={copied ? "Copied" : "Copy HTML code"}
              aria-label="Copy HTML code"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          )}

          <a
            className="side-icon-btn"
            href={downloadHref}
            download={attachment.name}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => {
              event.preventDefault();
              void triggerSafeDownload(downloadHref, attachment.name);
            }}
            title="Download file"
            aria-label="Download file"
          >
            <Download size={14} />
          </a>

          <a
            className="side-icon-btn"
            href={previewSrc}
            target="_blank"
            rel="noopener noreferrer"
            title="Open in new tab"
            aria-label="Open in new tab"
          >
            <ExternalLink size={14} />
          </a>

          <button
            type="button"
            className="side-icon-btn"
            onClick={onClose}
            title="Close preview"
            aria-label="Close preview"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="side-preview-body">
        {isHtml && activeTab === "preview" ? (
          <div className="side-preview-frame-wrap">
            <iframe
              key={`${attachment.id}-${currentVersion}-${reloadNonce}`}
              src={frameSrc}
              sandbox="allow-scripts"
              title={attachment.name}
              className="side-preview-iframe"
              style={{ width: deviceWidth }}
            />
          </div>
        ) : isHtml && activeTab === "code" ? (
          <pre className="side-preview-code">
            <code>{loadingCode ? "Loading source..." : codeText || "No source available."}</code>
          </pre>
        ) : isPdf ? (
          <iframe
            key={`${attachment.id}-${currentVersion}-${reloadNonce}`}
            src={frameSrc}
            title={attachment.name}
            className="side-preview-pdf"
          />
        ) : isImage ? (
          <div className="side-preview-image-wrap">
            <img
              key={`${attachment.id}-${currentVersion}-${reloadNonce}`}
              src={frameSrc}
              alt={attachment.name}
              className="side-preview-image"
            />
          </div>
        ) : (
          <div className="side-preview-download-card">
            <div className="side-download-icon">
              <FileText size={32} />
            </div>
            <h3>{attachment.name}</h3>
            <p>
              Previewing {attachment.kind.toUpperCase()} files inline is not supported in browser.
              Download the generated file to open it locally.
            </p>
            <a
              className="side-download-cta"
              href={downloadHref}
              download={attachment.name}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                event.preventDefault();
                void triggerSafeDownload(downloadHref, attachment.name);
              }}
            >
              <Download size={16} />
              <span>Download {attachment.kind.toUpperCase()}</span>
            </a>
          </div>
        )}
      </div>
    </aside>
  );
};
