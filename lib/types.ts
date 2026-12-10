export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type HubId =
  | "college_campus"
  | "city_metro_transit"
  | "mega_event_arena";

export type ItemKind = "lost" | "found";

export type ItemStatus =
  | "active"
  | "matched"
  | "pending_handover"
  | "recovered";

export type MatchStatus = "pending" | "verified" | "rejected" | "expired";

export type VerificationSessionStatus =
  | "pending"
  | "passed"
  | "failed"
  | "expired";

export type AgentTraceStatus = "started" | "completed" | "failed";

export type RecoverySessionStatus =
  | "pending"
  | "verified"
  | "completed"
  | "failed"
  | "expired";

export interface ItemRecord {
  id: string;
  user_id: string;
  kind: ItemKind;
  title: string;
  category: string;
  brand: string | null;
  color: string | null;
  public_description: string;
  hub_id: HubId;
  zone_id: string;
  occurred_at: string;
  preview_image_path: string | null;
  status: ItemStatus;
  created_at: string;
}

export interface PublicGalleryItem {
  id: string;
  kind: ItemKind;
  title: string;
  category: string;
  brand: string | null;
  color: string | null;
  public_description: string;
  hub_id: HubId;
  zone_id: string;
  occurred_at: string;
  preview_image_path: string | null;
  status: ItemStatus;
  created_at: string;
}

export interface ItemPrivateDetailsRecord {
  item_id: string;
  original_image_path: string | null;
  private_identifying_details: Json;
  vision_extraction: Json | null;
  contact_name: string;
  contact_email: string;
  created_at: string;
}

export interface MatchRecord {
  id: string;
  lost_item_id: string;
  found_item_id: string;
  visual_score: number;
  path_score: number;
  total_score: number;
  matching_reasons: Json;
  status: MatchStatus;
  created_at: string;
}

export interface VerificationQuestion {
  id: string;
  prompt: string;
  hint?: string;
}

export interface VerificationSessionRecord {
  id: string;
  match_id: string;
  claimant_id: string;
  questions: Json;
  private_answer_key: Json;
  attempts: number;
  status: VerificationSessionStatus;
  expires_at: string;
  created_at: string;
}

export interface AgentTraceRecord {
  id: string;
  item_id: string | null;
  match_id: string | null;
  agent_name: string;
  message: string;
  status: AgentTraceStatus;
  created_at: string;
}

export interface RecoverySessionRecord {
  id: string;
  match_id: string;
  pin_hash: string;
  pin_salt: string;
  attempts_remaining: number;
  safe_drop_zone: string;
  status: RecoverySessionStatus;
  expires_at: string;
  created_at: string;
}

export interface UploadedItemImages {
  originalPath: string;
  previewPath: string;
}

export interface Database {
  public: {
    Tables: {
      items: {
        Row: ItemRecord;
        Insert: {
          id?: string;
          user_id: string;
          kind: ItemKind;
          title: string;
          category: string;
          brand?: string | null;
          color?: string | null;
          public_description: string;
          hub_id: HubId;
          zone_id: string;
          occurred_at: string;
          preview_image_path?: string | null;
          status?: ItemStatus;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          kind?: ItemKind;
          title?: string;
          category?: string;
          brand?: string | null;
          color?: string | null;
          public_description?: string;
          hub_id?: HubId;
          zone_id?: string;
          occurred_at?: string;
          preview_image_path?: string | null;
          status?: ItemStatus;
          created_at?: string;
        };
        Relationships: [];
      };
      item_private_details: {
        Row: ItemPrivateDetailsRecord;
        Insert: {
          item_id: string;
          original_image_path?: string | null;
          private_identifying_details?: Json;
          vision_extraction?: Json | null;
          contact_name: string;
          contact_email: string;
          created_at?: string;
        };
        Update: {
          item_id?: string;
          original_image_path?: string | null;
          private_identifying_details?: Json;
          vision_extraction?: Json | null;
          contact_name?: string;
          contact_email?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      matches: {
        Row: MatchRecord;
        Insert: {
          id?: string;
          lost_item_id: string;
          found_item_id: string;
          visual_score: number;
          path_score: number;
          total_score: number;
          matching_reasons?: Json;
          status?: MatchStatus;
          created_at?: string;
        };
        Update: {
          id?: string;
          lost_item_id?: string;
          found_item_id?: string;
          visual_score?: number;
          path_score?: number;
          total_score?: number;
          matching_reasons?: Json;
          status?: MatchStatus;
          created_at?: string;
        };
        Relationships: [];
      };
      verification_sessions: {
        Row: VerificationSessionRecord;
        Insert: {
          id?: string;
          match_id: string;
          claimant_id: string;
          questions: Json;
          private_answer_key: Json;
          attempts?: number;
          status?: VerificationSessionStatus;
          expires_at: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          match_id?: string;
          claimant_id?: string;
          questions?: Json;
          private_answer_key?: Json;
          attempts?: number;
          status?: VerificationSessionStatus;
          expires_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      agent_traces: {
        Row: AgentTraceRecord;
        Insert: {
          id?: string;
          item_id?: string | null;
          match_id?: string | null;
          agent_name: string;
          message: string;
          status?: AgentTraceStatus;
          created_at?: string;
        };
        Update: {
          id?: string;
          item_id?: string | null;
          match_id?: string | null;
          agent_name?: string;
          message?: string;
          status?: AgentTraceStatus;
          created_at?: string;
        };
        Relationships: [];
      };
      recovery_sessions: {
        Row: RecoverySessionRecord;
        Insert: {
          id?: string;
          match_id: string;
          pin_hash: string;
          pin_salt: string;
          attempts_remaining?: number;
          safe_drop_zone: string;
          status?: RecoverySessionStatus;
          expires_at: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          match_id?: string;
          pin_hash?: string;
          pin_salt?: string;
          attempts_remaining?: number;
          safe_drop_zone?: string;
          status?: RecoverySessionStatus;
          expires_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      public_gallery_items: {
        Row: PublicGalleryItem;
        Relationships: [];
      };
    };
    Functions: {
      complete_recovery_handover: {
        Args: {
          p_recovery_session_id: string;
          p_match_id: string;
          p_finder_id: string;
          p_claimant_id: string;
        };
        Returns: {
          recovery_session_id: string;
          match_id: string;
          recovery_status: string;
          match_status: string;
          lost_item_id: string;
          found_item_id: string;
          items_status: string;
        }[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
