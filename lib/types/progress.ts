// Progress Indicators Types
export interface ProgressState {
  operations: Map<string, OperationProgress>;
  startOperation: (id: string, config: ProgressConfig) => void;
  updateProgress: (id: string, progress: number, status?: string) => void;
  completeOperation: (id: string, result?: unknown) => void;
  failOperation: (id: string, error: Error) => void;
  cancelOperation: (id: string) => void;
  getOperation: (id: string) => OperationProgress | undefined;
}

export interface OperationProgress {
  id: string;
  title: string;
  description?: string;
  progress: number; // 0-100
  status: string;
  startTime: Date;
  estimatedEndTime?: Date;
  /** Primo avanzamento ricevuto: una corsa ripresa parte già avanti, e quel lavoro non dice nulla sul ritmo. */
  baseline?: { progress: number; at: Date };
  canMinimize: boolean;
  canCancel: boolean;
  error?: Error;
  result?: unknown;
  isBackground?: boolean;
  /** Callback che AVVISA IL JOB della cancellazione (non serializzato: un
   *  job non sopravvive al riavvio, e infatti le operazioni ripristinate
   *  vengono marcate interrotte). Senza, Annulla era solo cosmesi. */
  onCancel?: () => void;
}

export interface ProgressConfig {
  title: string;
  description?: string;
  canMinimize?: boolean;
  canCancel?: boolean;
  estimatedDuration?: number; // in milliseconds
  isBackground?: boolean;
  onCancel?: () => void;
  onComplete?: (result?: unknown) => void;
  onError?: (error: Error) => void;
}

export interface ProgressUpdate {
  operationId: string;
  progress: number;
  status?: string;
  estimatedTimeRemaining?: number;
  data?: unknown;
}

export type ProgressEventType = 
  | 'operation_started'
  | 'operation_updated'
  | 'operation_completed'
  | 'operation_failed'
  | 'operation_cancelled';

export interface ProgressEvent {
  type: ProgressEventType;
  operationId: string;
  timestamp: Date;
  data?: unknown;
}

export interface ProgressNotification {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  progress?: number;
  actions?: Array<{
    label: string;
    action: () => void;
  }>;
  autoHide?: boolean;
  duration?: number;
}
