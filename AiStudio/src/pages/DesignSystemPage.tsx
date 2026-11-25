import React, { useState } from "react";
import {
  Button,
  StatusBadge,
  CitationChip,
  HighlightedPassage,
  TextInput,
  Composer,
  UserMessage,
  AssistantMessage,
  CodeBlock,
  ToolCallCard,
  ApprovalDialog,
  Toast,
  DropZone,
} from "../components";
import { Trash2 } from "lucide-react";
import "./DesignSystemPage.css";

export const DesignSystemPage: React.FC = () => {
  const [isStreamingDemo, setIsStreamingDemo] = useState(false);
  const [showApprovalModal, setShowApprovalModal] = useState(false);
  const dropProgress = 45;

  const samplePythonCode = `def merge_customer_data(left_df, right_df):
    """
    Safely merges two DataFrames with strict one-to-one validation.
    Prevents silent row duplication in downstream pipelines.
    """
    # Verify no duplicate keys exist on the joining key
    duplicates = left_df.duplicated(subset=['customer_id']).sum()
    if duplicates > 0:
        raise ValueError(f"Found {duplicates} duplicate customer IDs.")
        
    return left_df.merge(
        right_df,
        on="customer_id",
        how="inner",
        validate="one_to_one"
    )`;

  return (
    <div className="design-page">
      <header className="design-header">
        <div className="design-title-group">
          <span className="design-badge">v1.0 Spec</span>
          <h1>NorthMoon Studio Design System</h1>
          <p className="design-subtitle">
            Component verification & visual design specification testing page.
            Adheres strictly to the &ldquo;Quiet Workbench&rdquo; design language.
          </p>
        </div>
      </header>

      {/* 1. Color Palette Tokens */}
      <section className="design-section">
        <h2 className="section-title">1. Signature Colors & Tokens</h2>
        <p className="section-desc">
          Evaluated via modern CSS <code>light-dark()</code> variables. Toggle theme in the top bar to inspect automatic contrast shifts.
        </p>

        <div className="palette-grid">
          <div className="swatch-card" style={{ background: "var(--color-paper)" }}>
            <span className="swatch-name">Paper</span>
            <span className="swatch-sub">Background</span>
          </div>
          <div className="swatch-card" style={{ background: "var(--color-surface)", border: "1px solid var(--color-border)" }}>
            <span className="swatch-name">Surface</span>
            <span className="swatch-sub">Cards & Dialogs</span>
          </div>
          <div className="swatch-card" style={{ background: "var(--color-sunken)" }}>
            <span className="swatch-name">Sunken</span>
            <span className="swatch-sub">Sidebar & Wells</span>
          </div>
          <div className="swatch-card swatch-dark-text" style={{ background: "var(--color-tide)", color: "var(--color-on-tide)" }}>
            <span className="swatch-name">Tide</span>
            <span className="swatch-sub">Primary Action</span>
          </div>
          <div className="swatch-card" style={{ background: "var(--color-tide-soft)", color: "var(--color-ink)" }}>
            <span className="swatch-name">Tide Soft</span>
            <span className="swatch-sub">User Bubble</span>
          </div>
          <div className="swatch-card swatch-dark-text" style={{ background: "var(--color-saffron)", color: "#14202B" }}>
            <span className="swatch-name">Saffron</span>
            <span className="swatch-sub">Evidence Accent</span>
          </div>
          <div className="swatch-card" style={{ background: "var(--color-saffron-soft)", color: "var(--color-saffron-ink)" }}>
            <span className="swatch-name">Saffron Soft</span>
            <span className="swatch-sub">Citation Chip</span>
          </div>
        </div>
      </section>

      {/* 2. Buttons */}
      <section className="design-section">
        <h2 className="section-title">2. Buttons & Interaction States</h2>
        <p className="section-desc">
          Height 40px (desktop), 6px radius, font-size 14px (600 weight). 2px tide focus outline.
        </p>
        <div className="component-row">
          <Button variant="primary">Primary Action</Button>
          <Button variant="secondary">Secondary Action</Button>
          <Button variant="quiet">Quiet Button</Button>
          <Button variant="danger" icon={<Trash2 size={14} />}>
            Danger Action
          </Button>
          <Button variant="primary" disabled>
            Disabled
          </Button>
          <Button variant="primary" isLoading>
            Loading
          </Button>
        </div>
      </section>

      {/* 3. Citation Chips & Evidence (Signature Element) */}
      <section className="design-section">
        <h2 className="section-title">3. Citation Chips & Evidence (Signature Accent)</h2>
        <p className="section-desc">
          Saffron is reserved exclusively for verifiable sources, citations, and evidence markings.
        </p>
        <div className="component-row">
          <CitationChip index={1} source="Report.pdf" page={4} onClick={() => alert("Citation 1 clicked")} />
          <CitationChip index={2} source="Architecture.pdf" page={12} onClick={() => alert("Citation 2 clicked")} />
          <CitationChip index={3} source="Dataset_Evaluation.pdf" page={3} onClick={() => alert("Citation 3 clicked")} />
        </div>
        <div style={{ maxWidth: "560px", marginTop: "12px" }}>
          <HighlightedPassage>
            &ldquo;When training on local datasets, verify with df.duplicated(subset=key).sum() to ensure every citation maps to a unique source passage.&rdquo;
          </HighlightedPassage>
        </div>
      </section>

      {/* 4. Status Badges */}
      <section className="design-section">
        <h2 className="section-title">4. Status Badges</h2>
        <div className="component-row">
          <StatusBadge status="success" label="Indexed" />
          <StatusBadge status="success" label="Loaded" />
          <StatusBadge status="info" label="Indexing (page 12 of 40)" />
          <StatusBadge status="warning" label="Slow (CPU offload)" />
          <StatusBadge status="error" label="Failed" />
        </div>
      </section>

      {/* 5. Tool Call Cards */}
      <section className="design-section">
        <h2 className="section-title">5. Tool Call Cards</h2>
        <p className="section-desc">
          Monospace name, execution state, expandable arguments and results.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxWidth: "600px" }}>
          <ToolCallCard
            toolName="search_documents"
            status="running"
          />
          <ToolCallCard
            toolName="search_documents"
            status="done"
            duration="0.4 s"
            args={{ query: "pandas merge duplication", max_results: 3 }}
            result="Found 3 references across 2 documents with score > 0.82"
          />
          <ToolCallCard
            toolName="write_file"
            status="failed"
            errorMessage="Folder is read-only"
            args={{ path: "notes/merge.md", size: "1.2 KB" }}
            result="Permission denied: check local file permissions."
          />
        </div>
      </section>

      {/* 6. Messages & Streaming Caret */}
      <section className="design-section">
        <h2 className="section-title">6. Conversation Messages & Serif Typography</h2>
        <p className="section-desc">
          Assistant responses set in <code>Source Serif 4</code> at strict 68ch measure. Streaming caret blinks at 1-second intervals.
        </p>

        <div style={{ display: "flex", gap: "8px", marginBottom: "16px" }}>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setIsStreamingDemo(!isStreamingDemo)}
          >
            {isStreamingDemo ? "Pause Streaming Demo" : "Simulate Streaming Caret"}
          </Button>
        </div>

        <div className="messages-demo-container">
          <UserMessage content="Why does my merge duplicate rows in pandas?" />

          <AssistantMessage
            modelName="qwen3:8b"
            isStreaming={isStreamingDemo}
            isLatest={true}
          >
            <p>
              Duplicate keys on both sides multiply the rows. If a key appears twice in the left DataFrame and three times in the right DataFrame, the merged result produces six rows.
            </p>
            <p>
              Always check your join keys before merging with <code>df.duplicated(subset=key).sum()</code> and explicitly specify the validation argument:
            </p>
            <CodeBlock language="python" code="df.merge(other, on='customer_id', validate='one_to_one')" />
            <div style={{ marginTop: "12px" }}>
              <CitationChip index={1} source="Report.pdf" page={4} />
            </div>
          </AssistantMessage>
        </div>
      </section>

      {/* 7. Code Blocks */}
      <section className="design-section">
        <h2 className="section-title">7. Syntax Code Block</h2>
        <div style={{ maxWidth: "680px" }}>
          <CodeBlock language="python" code={samplePythonCode} />
        </div>
      </section>

      {/* 8. Text Inputs & Composer */}
      <section className="design-section">
        <h2 className="section-title">8. Input Wells & Interactive Composer</h2>
        <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "680px" }}>
          <TextInput
            label="Ollama API Address"
            defaultValue="http://127.0.0.1:11434"
            helperText="Local Ollama instance socket URL"
          />
          <TextInput
            label="Data Directory (Validation Error Demo)"
            defaultValue="/restricted/root/data"
            error="Folder is read-only. Choose another folder."
          />

          <div style={{ marginTop: "8px" }}>
            <div className="sub-heading">Composer State:</div>
            <Composer
              isStreaming={isStreamingDemo}
              onSend={(text) => alert(`Message sent: ${text}`)}
              onStop={() => setIsStreamingDemo(false)}
            />
          </div>
        </div>
      </section>

      {/* 9. Upload Drop Zone */}
      <section className="design-section">
        <h2 className="section-title">9. Upload Drop Zone</h2>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px", maxWidth: "720px" }}>
          <DropZone />
          <DropZone
            isUploading={true}
            fileName="Engineering_Roadmap.pdf"
            fileSize="4.2 MB"
            uploadProgress={dropProgress}
          />
        </div>
      </section>

      {/* 10. Toasts & Confirmation Dialogs */}
      <section className="design-section">
        <h2 className="section-title">10. Toasts & Approval Modal</h2>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", maxWidth: "420px" }}>
          <Toast status="success" message="Feedback saved" actionLabel="Undo" onAction={() => alert("Undo")} />
          <Toast status="error" message="Can't reach Ollama. Start it first." actionLabel="Retry" onAction={() => alert("Retry")} />
          <Toast status="warning" message="Slow model offload to CPU." />
          <Toast status="info" message="Indexing Report.pdf (page 12 of 40)" />

          <div style={{ marginTop: "12px" }}>
            <Button variant="primary" onClick={() => setShowApprovalModal(true)}>
              Test Tool Approval Modal
            </Button>
          </div>
        </div>
      </section>

      {/* Approval Dialog Modal */}
      <ApprovalDialog
        isOpen={showApprovalModal}
        toolName="write_file"
        description="The assistant wants to save changes to notes/merge.md."
        details={{ path: "notes/merge.md", size: "1.2 KB" }}
        onDeny={() => setShowApprovalModal(false)}
        onAllowOnce={() => {
          alert("Tool execution approved!");
          setShowApprovalModal(false);
        }}
      />
    </div>
  );
};
