import React, { useRef, useState } from "react";
import { UploadCloud, FileText, AlertCircle } from "lucide-react";
import "./DropZone.css";

export interface DropZoneProps {
  onFileDrop?: (file: File) => void;
  accept?: string;
  isUploading?: boolean;
  uploadProgress?: number; // 0 to 100
  fileName?: string;
  fileSize?: string;
  error?: string;
}

export const DropZone: React.FC<DropZoneProps> = ({
  onFileDrop,
  accept = ".pdf,application/pdf",
  isUploading = false,
  uploadProgress = 0,
  fileName,
  fileSize,
  error,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const openFilePicker = () => {
    if (isUploading) return;
    fileInputRef.current?.click();
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isUploading) {
      setIsDragOver(true);
    }
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (isUploading) return;
    const droppedFile = e.dataTransfer.files?.[0];
    if (droppedFile) {
      onFileDrop?.(droppedFile);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      onFileDrop?.(selectedFile);
    }
    e.target.value = "";
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isUploading) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openFilePicker();
    }
  };

  return (
    <div
      className="dropzone"
      role="button"
      tabIndex={isUploading ? -1 : 0}
      aria-label="Upload PDF document"
      aria-disabled={isUploading}
      data-over={isDragOver}
      data-uploading={isUploading}
      data-error={Boolean(error)}
      onClick={openFilePicker}
      onKeyDown={handleKeyDown}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={accept}
        className="dropzone-input"
        tabIndex={-1}
        aria-hidden="true"
        disabled={isUploading}
        onChange={handleFileChange}
      />
      {isUploading ? (
        <div className="dropzone-uploading">
          <div className="dropzone-file-meta">
            <FileText size={20} className="icon-tide" />
            <div>
              <div className="dropzone-filename">{fileName || "Uploading document..."}</div>
              {fileSize && <div className="dropzone-filesize">{fileSize}</div>}
            </div>
          </div>
          <div className="progress">
            <i style={{ width: `${uploadProgress}%` }} />
          </div>
          <div className="dropzone-percent">{uploadProgress}% complete</div>
        </div>
      ) : error ? (
        <div className="dropzone-content">
          <AlertCircle size={28} className="icon-danger" />
          <div className="dropzone-title">Upload failed</div>
          <div className="dropzone-error-msg">{error}</div>
          <div className="dropzone-subtitle">Click or drop another PDF to try again</div>
        </div>
      ) : (
        <div className="dropzone-content">
          <UploadCloud size={32} className="dropzone-icon" />
          <div className="dropzone-title">
            {isDragOver ? "Release to upload" : "Drop a PDF here"}
          </div>
          <div className="dropzone-subtitle">or browse files from your computer</div>
          <span className="dropzone-hint">Max file size 10 MB &bull; PDFs only</span>
        </div>
      )}
    </div>
  );
};
