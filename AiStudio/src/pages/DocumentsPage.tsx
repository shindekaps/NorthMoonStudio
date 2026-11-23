import React, { useState } from "react";
import { DropZone } from "../components/DropZone/DropZone";
import { StatusBadge } from "../components/StatusBadge/StatusBadge";
import { Button } from "../components/button/Button";
import type { DocumentItem } from "../types";
import { ragService } from "../services/rag";
import { storageService } from "../services/storage";
import { apiService } from "../services/api";
import { FileText, Trash2, Layers } from "lucide-react";
import "./DocumentsPage.css";

export interface DocumentsPageProps {
  documents: DocumentItem[];
  onDocumentsChange: (docs: DocumentItem[]) => void;
}

export const DocumentsPage: React.FC<DocumentsPageProps> = ({
  documents = [],
  onDocumentsChange,
}) => {
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [currentFile, setCurrentFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState<string | undefined>();

  const handleFileDrop = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setUploadError("Only PDF files can be indexed. Choose a PDF.");
      return;
    }

    if (file.size > 50 * 1024 * 1024) {
      setUploadError("That file is over 50 MB. Choose a smaller PDF or split it.");
      return;
    }

    setUploadError(undefined);
    setCurrentFile(file);
    setIsUploading(true);
    setUploadProgress(20);

    const newDocId = `doc-${Date.now()}`;
    const newDoc: DocumentItem = {
      id: newDocId,
      name: file.name,
      size: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
      uploadDate: new Date().toISOString(),
      status: "indexing",
      pages: 1,
      chunks: [],
    };

    const updated = [newDoc, ...documents];
    onDocumentsChange(updated);
    storageService.saveDocuments(updated);

    try {
      setUploadProgress(40);
      const isBackend = await apiService.isBackendAvailable();
      let savedDoc: DocumentItem;

      if (isBackend) {
        setUploadProgress(60);
        // Real server-side PDF text extraction, nomic-embed-text vector embeddings, and LanceDB indexing
        savedDoc = await apiService.uploadDocument(file);
      } else {
        // Local client fallback
        const { pages, chunks } = await ragService.parsePdfFile(file);
        savedDoc = {
          ...newDoc,
          status: "indexed" as const,
          pages,
          chunks,
        };
      }

      setUploadProgress(100);
      const finalDocs = updated.map((d) => (d.id === newDocId ? savedDoc : d));
      onDocumentsChange(finalDocs);
      storageService.saveDocuments(finalDocs);
      setIsUploading(false);
      setUploadProgress(0);
      setCurrentFile(null);
    } catch (err: any) {
      setUploadError(err.message || "Failed to extract and index PDF.");
      const cleaned = updated.filter((d) => d.id !== newDocId);
      onDocumentsChange(cleaned);
      storageService.saveDocuments(cleaned);
      setIsUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    const next = documents.filter((d) => d.id !== id);
    onDocumentsChange(next);
    storageService.saveDocuments(next);
    try {
      await apiService.deleteDocument(id);
    } catch {
      // offline fallback
    }
  };

  return (
    <div className="documents-page">
      <div className="documents-header">
        <h1>Manage Documents (RAG)</h1>
        <p className="documents-subtitle">
          Upload local PDFs to ground the assistant in your private engineering documents. All text extraction and chunking stays on this PC.
        </p>
      </div>

      <div className="documents-upload-section">
        <DropZone
          onFileDrop={handleFileDrop}
          isUploading={isUploading}
          uploadProgress={uploadProgress}
          fileName={currentFile?.name}
          fileSize={currentFile ? `${(currentFile.size / (1024 * 1024)).toFixed(1)} MB` : undefined}
          error={uploadError}
        />
      </div>

      <div className="documents-list-section">
        <div className="documents-list-header">
          <h2>Indexed Documents ({documents.length})</h2>
        </div>

        {documents.length === 0 ? (
          <div className="documents-empty-state">
            <Layers size={32} />
            <p>No documents uploaded yet. Drag and drop a PDF above to begin.</p>
          </div>
        ) : (
          <div className="documents-table">
            <div className="documents-row head">
              <span className="col-name">Document</span>
              <span className="col-size">Size</span>
              <span className="col-pages">Pages & Chunks</span>
              <span className="col-status">Index Status</span>
              <span className="col-actions">Actions</span>
            </div>

            {documents.map((doc) => (
              <div key={doc.id} className="documents-row">
                <div className="col-name file-info">
                  <FileText size={16} className="file-icon" />
                  <span className="file-title">{doc.name}</span>
                </div>
                <div className="col-size">{doc.size}</div>
                <div className="col-pages">
                  {doc.pages} {doc.pages === 1 ? "page" : "pages"}
                  {doc.chunks && doc.chunks.length > 0 ? ` • ${doc.chunks.length} chunks` : ""}
                </div>
                <div className="col-status">
                  <StatusBadge
                    status={
                      doc.status === "indexed"
                        ? "success"
                        : doc.status === "indexing"
                        ? "info"
                        : "error"
                    }
                    label={
                      doc.status === "indexed"
                        ? "Indexed"
                        : doc.status === "indexing"
                        ? "Indexing..."
                        : "Failed"
                    }
                  />
                </div>
                <div className="col-actions">
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={() => handleDelete(doc.id)}
                    aria-label={`Delete ${doc.name}`}
                    title="Delete document"
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
