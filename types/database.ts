export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type VideoStatus =
  | 'draft'
  | 'processing'
  | 'published'
  | 'rejected'
  | 'archived'
  | 'deleted';

/** 016 — public : tout le monde ; followers : abonnés ; private : créateur seul. */
export type VideoVisibility = 'public' | 'followers' | 'private';

export type NotificationType = 'like' | 'comment' | 'follow' | 'system' | string;

export type ReportTargetType = 'video' | 'user' | 'comment' | 'live' | 'live_comment';
export type ReportStatus =
  | 'open'
  | 'in_review'
  | 'actioned'
  | 'dismissed'
  | 'escalated'
  | 'reviewed';
/** Migration 017 : état de modération d'une vidéo, d'un commentaire, d'un live. */
export type ModerationState = 'visible' | 'held' | 'removed';

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          username: string | null;
          display_name: string | null;
          bio: string | null;
          avatar_url: string | null;
          created_at: string;
          /** Migration 017 — absent avant application. */
          suspended_until?: string | null;
          /** Migration 023 — badge First (1..100), attribué par le serveur. */
          first_rank?: number | null;
        };
        Insert: {
          id: string;
          username?: string | null;
          display_name?: string | null;
          bio?: string | null;
          avatar_url?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          username?: string | null;
          display_name?: string | null;
          bio?: string | null;
          avatar_url?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      videos: {
        Row: {
          id: string;
          user_id: string;
          storage_path: string;
          thumbnail_url: string | null;
          media_type: 'video' | 'image';
          cover_path: string | null;
          status: VideoStatus;
          category: string | null;
          caption: string | null;
          hashtags: string[] | null;
          region: string | null;
          tag: string | null;
          like_count: number;
          share_count: number;
          save_count: number;
          repost_of: string | null;
          sound_id: string | null;
          event_id: string | null;
          filter_id: string | null;
          created_at: string;
          /** 016 — absents tant que la migration n'est pas appliquée. */
          visibility?: VideoVisibility;
          allow_comments?: boolean;
          allow_reuse?: boolean;
          ai_generated?: boolean;
          alt_text?: string | null;
          location_text?: string | null;
          /** 016 — réglages d'édition (lib/editMeta.ts), ≤ 16 Ko. */
          edit_meta?: Json | null;
          /** 020 — 18+ (thèmes matures licites) ; absents avant la migration. */
          is_mature?: boolean;
          /** 020 — 18+ imposé par un modérateur (lecture seule pour l'app). */
          mature_locked?: boolean;
        };
        Insert: {
          id?: string;
          user_id: string;
          storage_path: string;
          thumbnail_url?: string | null;
          media_type?: 'video' | 'image';
          cover_path?: string | null;
          status?: VideoStatus;
          category?: string | null;
          caption?: string | null;
          hashtags?: string[] | null;
          region?: string | null;
          tag?: string | null;
          like_count?: number;
          share_count?: number;
          save_count?: number;
          repost_of?: string | null;
          sound_id?: string | null;
          event_id?: string | null;
          filter_id?: string | null;
          created_at?: string;
          visibility?: VideoVisibility;
          allow_comments?: boolean;
          allow_reuse?: boolean;
          ai_generated?: boolean;
          alt_text?: string | null;
          location_text?: string | null;
          edit_meta?: Json | null;
          is_mature?: boolean;
        };
        Update: {
          id?: string;
          user_id?: string;
          storage_path?: string;
          thumbnail_url?: string | null;
          media_type?: 'video' | 'image';
          cover_path?: string | null;
          status?: VideoStatus;
          category?: string | null;
          caption?: string | null;
          hashtags?: string[] | null;
          region?: string | null;
          tag?: string | null;
          like_count?: number;
          save_count?: number;
          event_id?: string | null;
          created_at?: string;
          visibility?: VideoVisibility;
          allow_comments?: boolean;
          allow_reuse?: boolean;
          ai_generated?: boolean;
          alt_text?: string | null;
          location_text?: string | null;
          edit_meta?: Json | null;
          is_mature?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: 'videos_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'videos_repost_of_fkey';
            columns: ['repost_of'];
            isOneToOne: false;
            referencedRelation: 'videos';
            referencedColumns: ['id'];
          },
        ];
      };
      sounds: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          storage_path: string;
          duration_ms: number | null;
          use_count: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          storage_path: string;
          duration_ms?: number | null;
          use_count?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          storage_path?: string;
          duration_ms?: number | null;
          use_count?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'sounds_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };


      events: {
        Row: {
          id: string;
          title: string;
          description: string | null;
          cover_path: string | null;
          location_text: string | null;
          city: string | null;
          country: string | null;
          starts_at: string;
          ends_at: string | null;
          category: string;
          created_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          description?: string | null;
          cover_path?: string | null;
          location_text?: string | null;
          city?: string | null;
          country?: string | null;
          starts_at: string;
          ends_at?: string | null;
          category?: string;
          created_by: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          title?: string;
          description?: string | null;
          cover_path?: string | null;
          location_text?: string | null;
          city?: string | null;
          country?: string | null;
          starts_at?: string;
          ends_at?: string | null;
          category?: string;
          created_by?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'events_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      event_attendees: {
        Row: {
          event_id: string;
          user_id: string;
          status: 'going' | 'interested';
          created_at: string;
        };
        Insert: {
          event_id: string;
          user_id: string;
          status?: 'going' | 'interested';
          created_at?: string;
        };
        Update: {
          event_id?: string;
          user_id?: string;
          status?: 'going' | 'interested';
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_attendees_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_attendees_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };

      live_streams: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          description: string | null;
          category: string;
          thumbnail_path: string | null;
          visibility: 'public' | 'followers' | 'private';
          status: 'scheduled' | 'live' | 'ended' | 'cancelled';
          scheduled_at: string | null;
          started_at: string | null;
          ended_at: string | null;
          viewer_count: number;
          provider: string | null;
          provider_stream_id: string | null;
          created_at: string;
          /** 017 */
          moderation_state?: 'visible' | 'held' | 'removed';
          /** 019 (écrits par livekit-webhook, lecture seule pour l'app) */
          peak_viewer_count?: number;
          ended_reason?: string | null;
          host_left_at?: string | null;
          /** 020 — 18+ ; mature_locked imposé par un modérateur. */
          is_mature?: boolean;
          mature_locked?: boolean;
          /** 024 — video | audio (salon vocal). Absent avant 024. */
          kind?: 'video' | 'audio';
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          description?: string | null;
          category?: string;
          thumbnail_path?: string | null;
          visibility?: 'public' | 'followers' | 'private';
          status?: 'scheduled' | 'live' | 'ended' | 'cancelled';
          scheduled_at?: string | null;
          started_at?: string | null;
          ended_at?: string | null;
          viewer_count?: number;
          provider?: string | null;
          provider_stream_id?: string | null;
          created_at?: string;
          is_mature?: boolean;
          kind?: 'video' | 'audio';
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          description?: string | null;
          category?: string;
          thumbnail_path?: string | null;
          visibility?: 'public' | 'followers' | 'private';
          status?: 'scheduled' | 'live' | 'ended' | 'cancelled';
          scheduled_at?: string | null;
          started_at?: string | null;
          ended_at?: string | null;
          viewer_count?: number;
          provider?: string | null;
          provider_stream_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'live_streams_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };



      live_room_members: {
        Row: {
          id: string;
          live_id: string;
          user_id: string;
          role: 'host' | 'speaker' | 'listener';
          hand_raised_at: string | null;
          approved_at: string | null;
          muted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          live_id: string;
          user_id: string;
          role?: 'host' | 'speaker' | 'listener';
          hand_raised_at?: string | null;
        };
        Update: {
          role?: 'host' | 'speaker' | 'listener';
          hand_raised_at?: string | null;
          approved_at?: string | null;
          muted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'live_room_members_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'live_room_members_live_id_fkey';
            columns: ['live_id'];
            isOneToOne: false;
            referencedRelation: 'live_streams';
            referencedColumns: ['id'];
          },
        ];
      };

      series: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          description: string | null;
          cover_path: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          description?: string | null;
          cover_path?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          description?: string | null;
          cover_path?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'series_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      series_items: {
        Row: {
          series_id: string;
          video_id: string;
          position: number;
          created_at: string;
        };
        Insert: {
          series_id: string;
          video_id: string;
          position: number;
          created_at?: string;
        };
        Update: {
          series_id?: string;
          video_id?: string;
          position?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'series_items_series_id_fkey';
            columns: ['series_id'];
            isOneToOne: false;
            referencedRelation: 'series';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'series_items_video_id_fkey';
            columns: ['video_id'];
            isOneToOne: false;
            referencedRelation: 'videos';
            referencedColumns: ['id'];
          },
        ];
      };

      likes: {
        Row: {
          user_id: string;
          video_id: string;
          created_at: string;
        };
        Insert: {
          user_id: string;
          video_id: string;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          video_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'likes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'likes_video_id_fkey';
            columns: ['video_id'];
            isOneToOne: false;
            referencedRelation: 'videos';
            referencedColumns: ['id'];
          },
        ];
      };

      saves: {
        Row: {
          user_id: string;
          video_id: string;
          created_at: string;
        };
        Insert: {
          user_id: string;
          video_id: string;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          video_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'saves_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'saves_video_id_fkey';
            columns: ['video_id'];
            isOneToOne: false;
            referencedRelation: 'videos';
            referencedColumns: ['id'];
          },
        ];
      };
      comments: {
        Row: {
          id: string;
          video_id: string;
          user_id: string;
          body: string;
          created_at: string;
          /** Migration 017 — absent avant application. */
          moderation_state?: ModerationState;
        };
        Insert: {
          id?: string;
          video_id: string;
          user_id: string;
          body: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          video_id?: string;
          user_id?: string;
          body?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'comments_video_id_fkey';
            columns: ['video_id'];
            isOneToOne: false;
            referencedRelation: 'videos';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'comments_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      follows: {
        Row: {
          follower_id: string;
          following_id: string;
          created_at: string;
        };
        Insert: {
          follower_id: string;
          following_id: string;
          created_at?: string;
        };
        Update: {
          follower_id?: string;
          following_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'follows_follower_id_fkey';
            columns: ['follower_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'follows_following_id_fkey';
            columns: ['following_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      notifications: {
        Row: {
          id: string;
          user_id: string;
          actor_id: string | null;
          type: string;
          video_id: string | null;
          body: string | null;
          read_at: string | null;
          created_at: string;
          /** Migration 017 : code et catégorie des notifications système. */
          meta?: Record<string, unknown> | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          actor_id?: string | null;
          type: string;
          video_id?: string | null;
          body?: string | null;
          read_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          actor_id?: string | null;
          type?: string;
          video_id?: string | null;
          body?: string | null;
          read_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'notifications_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'notifications_actor_id_fkey';
            columns: ['actor_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'notifications_video_id_fkey';
            columns: ['video_id'];
            isOneToOne: false;
            referencedRelation: 'videos';
            referencedColumns: ['id'];
          },
        ];
      };
      reports: {
        Row: {
          id: string;
          reporter_id: string;
          target_type: ReportTargetType;
          target_id: string;
          reason: string;
          status: ReportStatus;
          created_at: string;
        };
        Insert: {
          id?: string;
          reporter_id: string;
          target_type: ReportTargetType;
          target_id: string;
          reason?: string;
          status?: ReportStatus;
          created_at?: string;
        };
        Update: {
          id?: string;
          reporter_id?: string;
          target_type?: ReportTargetType;
          target_id?: string;
          reason?: string;
          status?: ReportStatus;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'reports_reporter_id_fkey';
            columns: ['reporter_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      blocks: {
        Row: {
          blocker_id: string;
          blocked_id: string;
          created_at: string;
        };
        Insert: {
          blocker_id: string;
          blocked_id: string;
          created_at?: string;
        };
        Update: {
          blocker_id?: string;
          blocked_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'blocks_blocker_id_fkey';
            columns: ['blocker_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'blocks_blocked_id_fkey';
            columns: ['blocked_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      reposts: {
        Row: {
          user_id: string;
          video_id: string;
          created_at: string;
        };
        Insert: {
          user_id: string;
          video_id: string;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          video_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'reposts_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'reposts_video_id_fkey';
            columns: ['video_id'];
            isOneToOne: false;
            referencedRelation: 'videos';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      /** 013_account_deletion — supprime le compte appelant et ses fichiers. */
      delete_own_account: {
        Args: Record<string, never>;
        Returns: undefined;
      };
      /** 015_video_soft_delete — soft delete d'une vidéo par son propriétaire. */
      soft_delete_own_video: {
        Args: { p_video_id: string };
        Returns: boolean;
      };
      /**
       * 022_video_delete_refs — suppression définitive par l'auteur ; classe
       * ses chemins {uid}/ en effaçables / gardés (encore désignés par une
       * autre ligne, sans filtre de visibilité).
       */
      delete_own_video_for_good: {
        Args: { p_video_id: string };
        Returns:
          | { ok: true; removable: string[]; kept: string[] }
          | { ok: false; reason: 'not_found' | 'moderation_hold' };
      };
      /** 020_age_mature — date de naissance déclarée (une seule fois) ; true = majeur. */
      set_my_birth_date: {
        Args: { p_birth_date: string };
        Returns: boolean;
      };
      /** 020_age_mature — « Afficher les contenus 18+ » (majeurs uniquement). */
      set_my_mature_opt_in: {
        Args: { p_on: boolean };
        Returns: boolean;
      };
      /** 020_age_mature — état de l'âge pour l'app (jamais la date elle-même). */
      get_my_age_status: {
        Args: Record<string, never>;
        Returns: { declared: boolean; adult: boolean; show_mature: boolean; min_age: number };
      };
      /** 018_keyword_filter — verdict du filtre de mots (jamais la liste). */
      nia_check_text: {
        Args: { p_text: string; p_field?: string };
        Returns: 'ok' | 'masked' | 'held' | 'refused';
      };
      /** 018_keyword_filter — décision d'un modérateur sur un contenu retenu. */
      mod_resolve_keyword_flag: {
        Args: { p_flag_id: string; p_decision: 'approve' | 'reject'; p_note?: string | null };
        Returns: undefined;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

export type ProfileRow = Database['public']['Tables']['profiles']['Row'];
export type VideoRow = Database['public']['Tables']['videos']['Row'];
export type LikeRow = Database['public']['Tables']['likes']['Row'];
export type CommentRow = Database['public']['Tables']['comments']['Row'];
export type FollowRow = Database['public']['Tables']['follows']['Row'];
export type NotificationRow = Database['public']['Tables']['notifications']['Row'];
export type ReportRow = Database['public']['Tables']['reports']['Row'];
export type BlockRow = Database['public']['Tables']['blocks']['Row'];
export type RepostRow = Database['public']['Tables']['reposts']['Row'];
export type SoundRow = Database['public']['Tables']['sounds']['Row'];
export type EventRow = Database['public']['Tables']['events']['Row'];
export type EventAttendeeRow = Database['public']['Tables']['event_attendees']['Row'];
export type LiveStreamRow = Database['public']['Tables']['live_streams']['Row'];
export type LiveRoomMemberRow = Database['public']['Tables']['live_room_members']['Row'];
export type SeriesRow = Database['public']['Tables']['series']['Row'];
export type SeriesItemRow = Database['public']['Tables']['series_items']['Row'];
