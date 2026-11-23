import React, { useState } from "react";
import { UploadCloud, FileText, AlertCircle } from "lucide-react";
import "./DropZone.css";

export interface DropZoneProps {
  onFileDrop?: (file: File) => void;
  isUploading?: boolean;
  uploadProgress?: number; // 0 to 100
  fileName?: string;
  fileSize?: string;
  error?: string;
}

export const DropZone: React.FC<DropZoneProps> = ({
  onFileDrop,
  isUploading = false,
  uploadProgress = 0,
  fileName,
  fileSize,
  error,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      onFileDrop?.(e.dataTransfer.files[0]);
    }
  };

  return (
    <div
      className="dropzone"
      data-over={isDragOver}
      data-error={Boolean(error)}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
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
        </div>
      ) : (
        <div className="dropzone-content">
          <UploadCloud size={32} className="dropzone-icon" />
          <div className="dropzone-title">
            {isDragOver ? "Release to upload" : "Drop a PDF here"}
          </div>
          <div className="dropzone-subtitle">or browse files from your computer</div>
          <span className="dropzone-hint">Max file size 50 MB &bull; PDFs only</span>
        </div>
      )}
    </div>
  );
};
