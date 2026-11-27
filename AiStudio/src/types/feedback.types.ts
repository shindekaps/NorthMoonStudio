/**
 * Persisted feedback entry used for reviewing and exporting fine-tuning datasets.
 */
export interface FeedbackLogItem {
  id: string;
  conversationId: string;
  messageId: string;
  createdAt: string;
  model: string;
  systemPrompt?: string;
  userPrompt: string;
  modelAnswer: string;
  rating: 1 | -1;
  correctedAnswer?: string;
  approvedForTraining: boolean;
  containsSensitive: boolean;
}
