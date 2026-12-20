import React, { useRef, useState } from "react";
import { CheckCircle2, Download, HardDriveUpload, ShieldCheck, Upload, X } from "lucide-react";
import { triggerBinaryDownload } from "../export/pdfExporter";
import {
  exportFullLibraryBackup,
  parseAndValidateBackup,
  restoreFullLibraryBackup,
  type MarginaliaBackupFile,
  type RestoreMode,
  type RestoreResult,
} from "../storage/backupRestore";

interface BackupImportModalProps {
  open: boolean;
  onClose: () => void;
  onBeforeBackup: () => Promise<void>;
  onRestoreComplete: (result: RestoreResult) => Promise<void>;
}

export const BackupImportModal: React.FC<BackupImportModalProps> = ({
  open,
  onClose,
  onBeforeBackup,
  onRestoreComplete,
}) => {
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pendingBackup, setPendingBackup] = useState<{
    fileName: string;
    data: MarginaliaBackupFile;
  } | null>(null);
  const [restoreMode, setRestoreMode] = useState<RestoreMode>("merge");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleCreateBackup = async () => {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onBeforeBackup();
      const { backup, json, filename } = await exportFullLibraryBackup();
      const bytes = new TextEncoder().encode(json);
      triggerBinaryDownload(bytes, filename, "application/json");
      setStatusMessage(
        `Backed up 100%: ${backup.stats.documentCount} documents (${backup.stats.pdfCount} PDFs, ${backup.stats.webCount} web), ${backup.stats.highlightCount} marks, ${backup.stats.stickyCount} sticky notes, ${backup.stats.strokeCount} ink strokes & all theme/color settings.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to create backup.");
    } finally {
      setBusy(false);
    }
  };

  const handleSelectBackupFile = async (file: File) => {
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const text = await file.text();
      const validated = parseAndValidateBackup(text);
      setPendingBackup({ fileName: file.name, data: validated });
    } catch (err) {
      setPendingBackup(null);
      setErrorMessage(err instanceof Error ? err.message : "Invalid backup file.");
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingBackup) return;
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const result = await restoreFullLibraryBackup(pendingBackup.data, restoreMode);
      await onRestoreComplete(result);
      setStatusMessage(
        `Restored 100%: ${result.restoredDocuments} documents, ${result.restoredHighlights} marks, ${result.restoredStickies} sticky notes, ${result.restoredStrokes} ink strokes & all preferences.`,
      );
      setPendingBackup(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to import backup.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Full Library Backup and Import"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="backup-modal-card">
        <div className="backup-modal-header">
          <div className="backup-modal-title">
            <ShieldCheck size={18} />
            <div>
              <h2>Backup &amp; Import</h2>
              <p>100% lossless archive of every document, PDF, web snapshot, annotation &amp; setting</p>
            </div>
          </div>
          <button
            type="button"
            className="book-icon-btn"
            aria-label="Close backup dialog"
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="backup-modal-sections">
          {/* Export 100% Backup */}
          <section className="backup-section">
            <h3>Create Full Backup</h3>
            <p className="backup-section-desc">
              Saves every local PDF file, clipped web article, ink stroke, underline, highlight,
              sticky note (typed &amp; handwritten), arrows, tags, reading positions, active theme,
              and saved custom colors into one portable <code>.marginalia.json</code> file.
            </p>
            <button
              type="button"
              className="bookshelf-primary-btn"
              disabled={busy}
              onClick={() => void handleCreateBackup()}
            >
              <Download size={15} />
              <span>{busy ? "Working…" : "Download Full Backup"}</span>
            </button>
          </section>

          {/* Import 100% Backup */}
          <section className="backup-section">
            <h3>Import Backup</h3>
            <p className="backup-section-desc">
              Restore a <code>.marginalia.json</code> backup on this PC or another device.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.marginalia.json,application/json"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleSelectBackupFile(f);
                e.target.value = "";
              }}
            />

            {!pendingBackup ? (
              <button
                type="button"
                className="backup-secondary-btn"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={15} />
                <span>Choose Backup File (.marginalia.json)</span>
              </button>
            ) : (
              <div className="backup-preview-box">
                <div className="backup-preview-head">
                  <strong>{pendingBackup.fileName}</strong>
                  <span>{new Date(pendingBackup.data.exportedAt).toLocaleString()}</span>
                </div>
                <div className="backup-preview-stats">
                  <span>{pendingBackup.data.stats.documentCount} documents</span>
                  <span>·</span>
                  <span>{pendingBackup.data.stats.highlightCount} marks</span>
                  <span>·</span>
                  <span>{pendingBackup.data.stats.stickyCount} notes</span>
                  <span>·</span>
                  <span>{pendingBackup.data.stats.strokeCount} ink</span>
                </div>

                <div className="backup-mode-group" role="radiogroup" aria-label="Import mode">
                  <label className="backup-mode-option">
                    <input
                      type="radio"
                      name="restore-mode"
                      checked={restoreMode === "merge"}
                      onChange={() => setRestoreMode("merge")}
                    />
                    <span>
                      <strong>Merge &amp; Restore</strong> — keeps newer local docs, restores everything in backup
                    </span>
                  </label>
                  <label className="backup-mode-option">
                    <input
                      type="radio"
                      name="restore-mode"
                      checked={restoreMode === "replace"}
                      onChange={() => setRestoreMode("replace")}
                    />
                    <span>
                      <strong>Replace Entire Library</strong> — exact 100% mirror of this backup
                    </span>
                  </label>
                </div>

                <div className="backup-preview-actions">
                  <button
                    type="button"
                    className="bookshelf-primary-btn"
                    disabled={busy}
                    onClick={() => void handleConfirmImport()}
                  >
                    <HardDriveUpload size={15} />
                    <span>{busy ? "Restoring…" : "Restore 100% Now"}</span>
                  </button>
                  <button
                    type="button"
                    className="backup-secondary-btn"
                    disabled={busy}
                    onClick={() => setPendingBackup(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>

        {statusMessage && (
          <div className="backup-alert backup-alert--ok" role="status">
            <CheckCircle2 size={15} />
            <span>{statusMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div className="backup-alert backup-alert--err" role="alert">
            <span>{errorMessage}</span>
          </div>
        )}
      </div>
    </div>
  );
};
