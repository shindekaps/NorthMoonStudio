import React, { useState, useEffect } from "react";
import { DropZone } from "../components/DropZone/DropZone";
import { StatusBadge } from "../components/StatusBadge/StatusBadge";
import { Button } from "../components/button/Button";
import { TextInput } from "../components/TextInput/TextInput";
import type { DocumentItem, Citation } from "../types";
import { getCitationAccuracy, ragService } from "../services/rag";
import { storageService } from "../services/storage";
import { apiService } from "../services/api";
import { triggerSafeDownload } from "../utils/download";
import {
  FileText,
  Trash2,
  Download,
  Layers,
  Database,
  Sparkles,
  Search,
  Plus,
  UploadCloud,
  FileCode,
  CheckCircle2,
} from "lucide-react";
import "./DocumentsPage.css";

export interface DocumentsPageProps {
  documents: DocumentItem[];
  onDocumentsChange: (docs: DocumentItem[]) => void;
}

export const DocumentsPage: React.FC<DocumentsPageProps> = ({
  documents = [],
  onDocumentsChange,
}) => {
  // Tabs: 'upload' | 'text' | 'search'
  const [activeSubTab, setActiveSubTab] = useState<"upload" | "text" | "search">("upload");

  // Upload State
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [currentFile, setCurrentFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState<string | undefined>();

  // Text Note Ingestion State
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [isIndexingText, setIsIndexingText] = useState(false);
  const [noteSuccess, setNoteSuccess] = useState(false);

  // Semantic Search Tester State
  const [testQuery, setTestQuery] = useState("");
  const [testResults, setTestResults] = useState<Citation[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  // RAG Stats
  const [ragStats, setRagStats] = useState<{
    totalDocuments: number;
    totalChunks: number;
    embeddingModel: string;
    embeddingDimension: number;
    vectorStore: string;
    storagePath: string;
    activeGrounding: boolean;
  } | null>(null);

  const loadRagStats = async () => {
    try {
      const stats = await apiService.getRagStats();
      setRagStats(stats);
    } catch {
      // Backend not running yet
    }
  };

  useEffect(() => {
    let cancelled = false;
    apiService
      .getRagStats()
      .then((stats) => {
        if (!cancelled) setRagStats(stats);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [documents.length]);

  // 1. Handle PDF Upload
  const handleFileDrop = async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setUploadError("Only PDF files can be indexed. Choose a PDF.");
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setUploadError("That file is over 10 MB. Choose a smaller PDF or split it.");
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
      loadRagStats();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to extract and index PDF.";
      setUploadError(msg);
      const cleaned = updated.filter((d) => d.id !== newDocId);
      onDocumentsChange(cleaned);
      storageService.saveDocuments(cleaned);
      setIsUploading(false);
    }
  };

  // 2. Handle Text / Markdown Ingestion
  const handleAddTextNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteContent.trim() || isIndexingText) return;

    setIsIndexingText(true);
    try {
      const savedDoc = await apiService.addTextDocument(noteTitle.trim(), noteContent.trim());
      const nextDocs = [savedDoc, ...documents];
      onDocumentsChange(nextDocs);
      storageService.saveDocuments(nextDocs);
      setNoteTitle("");
      setNoteContent("");
      setNoteSuccess(true);
      setTimeout(() => setNoteSuccess(false), 3000);
      loadRagStats();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      alert(`Error indexing note: ${msg}`);
    } finally {
      setIsIndexingText(false);
    }
  };

  // 3. Handle Semantic Search Test
  const handleTestSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testQuery.trim() || isSearching) return;

    setIsSearching(true);
    setHasSearched(true);
    try {
      const isBackend = await apiService.isBackendAvailable();
      if (isBackend) {
        const results = await apiService.searchRag(testQuery.trim());
        setTestResults(results);
      } else {
        const results = ragService.searchDocuments(testQuery.trim(), documents);
        setTestResults(results);
      }
    } catch {
      setTestResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  // 4. Handle Delete Document
  const handleDelete = async (id: string) => {
    const next = documents.filter((d) => d.id !== id);
    onDocumentsChange(next);
    storageService.saveDocuments(next);
    try {
      await apiService.deleteDocument(id);
      loadRagStats();
    } catch {
      // offline fallback
    }
  };

  return (
    <div className="documents-page">
      <div className="documents-header">
        <div className="documents-header-left">
          <h1>Knowledge Base & RAG Admin</h1>
          <p className="documents-subtitle">
            Index documents once into LanceDB with <code>nomic-embed-text</code>. Once indexed, documents stay persistently active and ground all your chat conversations — no need to re-upload files.
          </p>
        </div>
      </div>

      {/* RAG System Status Card */}
      <div className="rag-stats-banner">
        <div className="rag-stat-item">
          <Database size={16} className="stat-icon" />
          <div className="stat-text">
            <span className="stat-label">Vector Database</span>
            <span className="stat-val">{ragStats?.vectorStore || "LanceDB (Native Disk ANN)"}</span>
          </div>
        </div>
        <div className="rag-stat-item">
          <Sparkles size={16} className="stat-icon" />
          <div className="stat-text">
            <span className="stat-label">Embedding Engine</span>
            <span className="stat-val">{ragStats?.embeddingModel || "nomic-embed-text (768d)"}</span>
          </div>
        </div>
        <div className="rag-stat-item">
          <Layers size={16} className="stat-icon" />
          <div className="stat-text">
            <span className="stat-label">Indexed Knowledge</span>
            <span className="stat-val">
              {documents.length} documents • {ragStats?.totalChunks ?? documents.length} chunks
            </span>
          </div>
        </div>
        <div className="rag-stat-badge" title="All chat conversations automatically retrieve matching context from this knowledge base">
          <span className="active-dot" />
          <span>Active Grounding</span>
        </div>
      </div>

      {/* Action Mode Navigation Tabs */}
      <div className="rag-action-tabs">
        <button
          type="button"
          className={`rag-tab-btn ${activeSubTab === "upload" ? "active" : ""}`}
          onClick={() => setActiveSubTab("upload")}
        >
          <UploadCloud size={16} />
          <span>Upload PDF Document</span>
        </button>
        <button
          type="button"
          className={`rag-tab-btn ${activeSubTab === "text" ? "active" : ""}`}
          onClick={() => setActiveSubTab("text")}
        >
          <FileCode size={16} />
          <span>Add Markdown / Text Note</span>
        </button>
        <button
          type="button"
          className={`rag-tab-btn ${activeSubTab === "search" ? "active" : ""}`}
          onClick={() => setActiveSubTab("search")}
        >
          <Search size={16} />
          <span>Test Vector Retrieval</span>
        </button>
      </div>

      {/* Tab 1: Upload PDF */}
      {activeSubTab === "upload" && (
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
      )}

      {/* Tab 2: Add Direct Text Note */}
      {activeSubTab === "text" && (
        <div className="rag-text-ingest-card">
          <div className="rag-card-header">
            <h3>Add Documentation or Engineering Guidelines</h3>
            <p>Paste architecture notes, code standards, or API specifications directly into LanceDB.</p>
          </div>
          <form className="rag-text-form" onSubmit={handleAddTextNote}>
            <TextInput
              placeholder="e.g. system_architecture.md, backend_api.txt, styling_rules.md"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              disabled={isIndexingText}
            />
            <textarea
              className="rag-text-textarea"
              placeholder="Paste markdown content, code guidelines, or technical documentation here..."
              rows={8}
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              disabled={isIndexingText}
            />
            <div className="rag-form-actions">
              <Button
                variant="primary"
                type="submit"
                disabled={!noteTitle.trim() || !noteContent.trim() || isIndexingText}
                icon={noteSuccess ? <CheckCircle2 size={16} /> : <Plus size={16} />}
              >
                {isIndexingText
                  ? "Computing Embeddings & Indexing..."
                  : noteSuccess
                  ? "Indexed Successfully!"
                  : "Index Note into LanceDB"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Tab 3: Test Vector Retrieval */}
      {activeSubTab === "search" && (
        <div className="rag-search-tester-card">
          <div className="rag-card-header">
            <h3>Semantic Search Tester</h3>
            <p>Query your LanceDB vector index using <code>nomic-embed-text</code> embeddings to verify retrieved citations.</p>
          </div>
          <form className="rag-tester-form" onSubmit={handleTestSearch}>
            <TextInput
              placeholder="e.g. What web server runs FastAPI? or How does GPU acceleration work?"
              value={testQuery}
              onChange={(e) => setTestQuery(e.target.value)}
            />
            <Button
              variant="primary"
              type="submit"
              disabled={!testQuery.trim() || isSearching}
              icon={<Search size={16} />}
            >
              {isSearching ? "Searching LanceDB..." : "Run Vector Search"}
            </Button>
          </form>

          {hasSearched && (
            <div className="rag-tester-results">
              <h4>Retrieved Passages ({testResults.length})</h4>
              {testResults.length === 0 ? (
                <div className="rag-no-matches">
                  <p>No matching passages found in the indexed knowledge base. Try a broader query or index more documents.</p>
                </div>
              ) : (
                <div className="rag-results-list">
                  {testResults.map((r, idx) => {
                    const accuracy = getCitationAccuracy(r);
                    return (
                      <div key={idx} className="rag-result-item">
                        <div className="rag-result-head">
                          <span className="rag-result-source">
                            <FileText size={14} />
                            {r.source} (Page {r.page})
                          </span>
                          <span className="rag-result-badge">
                            Rank #{r.index}
                            {typeof accuracy === "number" ? ` · ${accuracy}% match` : ""}
                          </span>
                        </div>
                        <p className="rag-result-excerpt">&ldquo;{r.excerpt}&rdquo;</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Table of Indexed Knowledge Base Documents */}
      <div className="documents-list-section">
        <div className="documents-list-header">
          <h2>Indexed Documents ({documents.length})</h2>
          <span className="sub-hint">Permanently stored in LanceDB & available to all chats</span>
        </div>

        {documents.length === 0 ? (
          <div className="documents-empty-state">
            <Layers size={32} />
            <p>No documents uploaded yet. Upload a PDF or add a text note above to begin grounding your assistant.</p>
          </div>
        ) : (
          <div className="documents-table">
            <div className="documents-row head">
              <span className="col-name">Document</span>
              <span className="col-size">Size</span>
              <span className="col-pages">Pages / Chunks</span>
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
                  {doc.fileUrl && (
                    <Button
                      variant="quiet"
                      size="sm"
                      onClick={() => void triggerSafeDownload(`${doc.fileUrl}?download=1`, doc.name)}
                      aria-label={`Download ${doc.name}`}
                      title="Download saved PDF"
                    >
                      <Download size={14} />
                    </Button>
                  )}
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
