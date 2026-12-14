export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      app_owners: {
        Row: {
          created_at: string
          singleton: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          singleton?: boolean
          user_id: string
        }
        Update: {
          created_at?: string
          singleton?: boolean
          user_id?: string
        }
        Relationships: []
      }
      campaign_inboxes: {
        Row: {
          campaign_id: string
          inbox_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          inbox_id: string
          user_id?: string
        }
        Update: {
          campaign_id?: string
          inbox_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_inboxes_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_inboxes_inbox_id_fkey"
            columns: ["inbox_id"]
            isOneToOne: false
            referencedRelation: "inboxes"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_lists: {
        Row: {
          campaign_id: string
          list_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          list_id: string
          user_id?: string
        }
        Update: {
          campaign_id?: string
          list_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_lists_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_lists_list_id_fkey"
            columns: ["list_id"]
            isOneToOne: false
            referencedRelation: "contact_lists"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_steps: {
        Row: {
          body: string
          campaign_id: string
          id: string
          position: number
          subject: string
          user_id: string
          wait_days: number
        }
        ComputedFields: never
        Insert: {
          body: string
          campaign_id: string
          id?: string
          position: number
          subject: string
          user_id?: string
          wait_days?: number
        }
        Update: {
          body?: string
          campaign_id?: string
          id?: string
          position?: number
          subject?: string
          user_id?: string
          wait_days?: number
        }
        Relationships: [
          {
            foreignKeyName: "campaign_steps_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
        ]
      }
      campaigns: {
        Row: {
          created_at: string
          days: number[]
          end_hour: number
          id: string
          max_gap: number
          min_gap: number
          name: string
          start_hour: number
          state: string
          timezone: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          days?: number[]
          end_hour?: number
          id?: string
          max_gap?: number
          min_gap?: number
          name: string
          start_hour?: number
          state?: string
          timezone?: string
          user_id?: string
        }
        Update: {
          created_at?: string
          days?: number[]
          end_hour?: number
          id?: string
          max_gap?: number
          min_gap?: number
          name?: string
          start_hour?: number
          state?: string
          timezone?: string
          user_id?: string
        }
        Relationships: []
      }
      contact_lists: {
        Row: {
          created_at: string
          id: string
          name: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      contacts: {
        Row: {
          company: string
          created_at: string
          custom_fields: NonNullable<Json>
          email: string
          first_name: string
          id: string
          last_name: string
          list_id: string
          status: string
          user_id: string
          website: string
        }
        ComputedFields: never
        Insert: {
          company?: string
          created_at?: string
          custom_fields?: NonNullable<Json>
          email: string
          first_name?: string
          id?: string
          last_name?: string
          list_id: string
          status?: string
          user_id?: string
          website?: string
        }
        Update: {
          company?: string
          created_at?: string
          custom_fields?: NonNullable<Json>
          email?: string
          first_name?: string
          id?: string
          last_name?: string
          list_id?: string
          status?: string
          user_id?: string
          website?: string
        }
        Relationships: [
          {
            foreignKeyName: "contacts_list_id_fkey"
            columns: ["list_id"]
            isOneToOne: false
            referencedRelation: "contact_lists"
            referencedColumns: ["id"]
          },
        ]
      }
      enrollments: {
        Row: {
          campaign_id: string
          contact_id: string
          due_at: string
          error_message: string | null
          id: string
          inbox_id: string | null
          last_message_id: string | null
          references_header: string
          status: string
          step_position: number
          thread_subject: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          contact_id: string
          due_at?: string
          error_message?: string | null
          id?: string
          inbox_id?: string | null
          last_message_id?: string | null
          references_header?: string
          status?: string
          step_position?: number
          thread_subject?: string | null
          user_id: string
        }
        Update: {
          campaign_id?: string
          contact_id?: string
          due_at?: string
          error_message?: string | null
          id?: string
          inbox_id?: string | null
          last_message_id?: string | null
          references_header?: string
          status?: string
          step_position?: number
          thread_subject?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "enrollments_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "enrollments_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "enrollments_inbox_id_fkey"
            columns: ["inbox_id"]
            isOneToOne: false
            referencedRelation: "inboxes"
            referencedColumns: ["id"]
          },
        ]
      }
      inbox_secrets: {
        Row: {
          app_password: string
          inbox_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_password: string
          inbox_id: string
          user_id: string
        }
        Update: {
          app_password?: string
          inbox_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inbox_secrets_inbox_id_fkey"
            columns: ["inbox_id"]
            isOneToOne: true
            referencedRelation: "inboxes"
            referencedColumns: ["id"]
          },
        ]
      }
      inboxes: {
        Row: {
          active: boolean
          created_at: string
          daily_limit: number
          email: string
          error_message: string | null
          id: string
          imap_uid: number
          imap_validity: string | null
          last_checked_at: string | null
          next_send_at: string
          sender_name: string
          signature: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          daily_limit?: number
          email: string
          error_message?: string | null
          id?: string
          imap_uid?: number
          imap_validity?: string | null
          last_checked_at?: string | null
          next_send_at?: string
          sender_name: string
          signature?: string
          status?: string
          user_id?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          daily_limit?: number
          email?: string
          error_message?: string | null
          id?: string
          imap_uid?: number
          imap_validity?: string | null
          last_checked_at?: string | null
          next_send_at?: string
          sender_name?: string
          signature?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      replies: {
        Row: {
          body: string
          campaign_id: string | null
          contact_id: string | null
          from_email: string
          id: string
          in_reply_to: string | null
          inbox_id: string
          label: string | null
          message_id: string
          received_at: string
          references_header: string
          subject: string
          unread: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          campaign_id?: string | null
          contact_id?: string | null
          from_email: string
          id?: string
          in_reply_to?: string | null
          inbox_id: string
          label?: string | null
          message_id: string
          received_at?: string
          references_header?: string
          subject: string
          unread?: boolean
          user_id: string
        }
        Update: {
          body?: string
          campaign_id?: string | null
          contact_id?: string | null
          from_email?: string
          id?: string
          in_reply_to?: string | null
          inbox_id?: string
          label?: string | null
          message_id?: string
          received_at?: string
          references_header?: string
          subject?: string
          unread?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "replies_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "replies_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "replies_inbox_id_fkey"
            columns: ["inbox_id"]
            isOneToOne: false
            referencedRelation: "inboxes"
            referencedColumns: ["id"]
          },
        ]
      }
      sent_emails: {
        Row: {
          body: string
          campaign_id: string | null
          contact_id: string | null
          enrollment_id: string | null
          id: string
          in_reply_to: string | null
          inbox_id: string
          message_id: string
          recipient: string
          references_header: string
          sent_at: string
          step_position: number | null
          subject: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          campaign_id?: string | null
          contact_id?: string | null
          enrollment_id?: string | null
          id?: string
          in_reply_to?: string | null
          inbox_id: string
          message_id: string
          recipient: string
          references_header?: string
          sent_at?: string
          step_position?: number | null
          subject: string
          user_id: string
        }
        Update: {
          body?: string
          campaign_id?: string | null
          contact_id?: string | null
          enrollment_id?: string | null
          id?: string
          in_reply_to?: string | null
          inbox_id?: string
          message_id?: string
          recipient?: string
          references_header?: string
          sent_at?: string
          step_position?: number | null
          subject?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sent_emails_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sent_emails_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sent_emails_enrollment_id_fkey"
            columns: ["enrollment_id"]
            isOneToOne: false
            referencedRelation: "enrollments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sent_emails_inbox_id_fkey"
            columns: ["inbox_id"]
            isOneToOne: false
            referencedRelation: "inboxes"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      activity_overview: { Args: Record<PropertyKey, never>; Returns: Json }
      claim_send: {
        Args: { p_enrollment: string; p_gap: number; p_inbox: string }
        Returns: boolean
      }
      is_workspace_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      launch_campaign: { Args: { p_id: string }; Returns: undefined }
      save_campaign: { Args: { p_data: Json }; Returns: string }
      signup_available: { Args: Record<PropertyKey, never>; Returns: boolean }
      workspace_stats: { Args: { p_days?: number }; Returns: Json }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
