interface MemorySummary {
  id: string; title: string; summary: string; kind: string; tags: string[];
  version: number; updated_at: string;
}
interface MemoryRecord extends MemorySummary {
  body: string; source: string; archived: boolean; offset: number;
  next_offset: number | null; total_chars: number;
}
interface Window {
  mote: {
    call<T>(method: string, params?: unknown): Promise<T>;
    dirty(value: boolean): Promise<void>;
    discard(): Promise<boolean>;
    copy(text: string): Promise<void>;
  };
}
