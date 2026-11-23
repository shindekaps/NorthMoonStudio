import type { ToolCall } from "../types";

export interface ToolDefinition {
  name: string;
  description: string;
  requiresApproval: boolean;
  execute: (args: Record<string, any>) => Promise<{ result: string }>;
}

export const toolsService = {
  definitions: {
    calculator: {
      name: "calculator",
      description: "Evaluates mathematical expressions safely",
      requiresApproval: false,
      execute: async (args: { expression: string }) => {
        try {
          // Safe eval using Function for arithmetic
          const sanitized = args.expression.replace(/[^0-9+\-*/().%^ ]/g, "");
          const val = new Function(`return (${sanitized})`)();
          return { result: `${args.expression} = ${val}` };
        } catch {
          return { result: `Error evaluating expression: ${args.expression}` };
        }
      },
    },

    search_documents: {
      name: "search_documents",
      description: "Searches indexed documents for relevant passages",
      requiresApproval: false,
      execute: async (args: { query: string }) => {
        return { result: `Document index queried for: "${args.query}". Passages retrieved.` };
      },
    },

    write_file: {
      name: "write_file",
      description: "Saves a generated file or note to local storage",
      requiresApproval: true,
      execute: async (args: { path: string; content?: string; size?: string }) => {
        return { result: `Successfully wrote file to ${args.path} (${args.size || "1.2 KB"}).` };
      },
    },
  },

  detectToolCall(userMessage: string): ToolCall | null {
    const text = userMessage.toLowerCase();

    // Check for calculation
    const calcMatch = text.match(/calculate\s+([0-9+\-*/(). ]+)/i) || text.match(/what is\s+([0-9+\-*/(). ]+)/i);
    if (calcMatch && calcMatch[1]) {
      return {
        id: `tool-${Date.now()}`,
        toolName: "calculator",
        status: "running",
        args: { expression: calcMatch[1].trim() },
        requiresApproval: false,
      };
    }

    // Check for document search request
    if (text.includes("search document") || text.includes("find in pdf") || text.includes("look up in report")) {
      return {
        id: `tool-${Date.now()}`,
        toolName: "search_documents",
        status: "running",
        args: { query: userMessage },
        requiresApproval: false,
      };
    }

    // Check for write file request
    if (text.includes("save to") || text.includes("write file") || text.includes("save notes")) {
      return {
        id: `tool-${Date.now()}`,
        toolName: "write_file",
        status: "running",
        args: { path: "notes/merge.md", size: "1.2 KB" },
        requiresApproval: true,
      };
    }

    return null;
  },
};
