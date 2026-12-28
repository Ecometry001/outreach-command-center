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
      ai_clients: {
        Row: {
          client_id: string
          created_at: string
          name: string
          redirect_uris: string[]
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          name: string
          redirect_uris: string[]
        }
        Update: {
          client_id?: string
          created_at?: string
          name?: string
          redirect_uris?: string[]
        }
        Relationships: []
      }
      ai_connections: {
        Row: {
          access: string
          access_expires_at: string | null
          access_hash: string | null
          client_id: string | null
          code_challenge: string | null
          code_expires_at: string | null
          code_hash: string | null
          created_at: string
          id: string
          last_used_at: string | null
          name: string
          prev_refresh_hash: string | null
          redirect_uri: string | null
          refresh_hash: string | null
          refreshed_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          access?: string
          access_expires_at?: string | null
          access_hash?: string | null
          client_id?: string | null
          code_challenge?: string | null
          code_expires_at?: string | null
          code_hash?: string | null
          created_at?: string
          id?: string
          last_used_at?: string | null
          name: string
          prev_refresh_hash?: string | null
          redirect_uri?: string | null
          refresh_hash?: string | null
          refreshed_at?: string | null
          user_id: string
        }
        Update: {
          access?: string
          access_expires_at?: string | null
          access_hash?: string | null
          client_id?: string | null
          code_challenge?: string | null
          code_expires_at?: string | null
          code_hash?: string | null
          created_at?: string
          id?: string
          last_used_at?: string | null
          name?: string
          prev_refresh_hash?: string | null
          redirect_uri?: string | null
          refresh_hash?: string | null
          refreshed_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_connections_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "ai_clients"
            referencedColumns: ["client_id"]
          },
        ]
      }
      ai_usage: {
        Row: {
          day: string
          used: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          day: string
          used?: number
          user_id: string
        }
        Update: {
          day?: string
          used?: number
          user_id?: string
        }
        Relationships: []
      }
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
      app_settings: {
        Row: {
          ai_api_key: string
          alert_email: string
          auto_clean_bounces: boolean
          booking_link: string
          followup_enabled: boolean
          followup_lookback_days: number
          followup_max: number
          followup_mode: string
          followup_wait_days: number
          history_limit: number
          notify_email: string | null
          offer: string
          scraper_api_key: string | null
          telegram_chat_id: string
          telegram_token: string
          updated_at: string
          user_id: string
          verifier_api_key: string
        }
        ComputedFields: never
        Insert: {
          ai_api_key?: string
          alert_email?: string
          auto_clean_bounces?: boolean
          booking_link?: string
          followup_enabled?: boolean
          followup_lookback_days?: number
          followup_max?: number
          followup_mode?: string
          followup_wait_days?: number
          history_limit?: number
          notify_email?: string | null
          offer?: string
          scraper_api_key?: string | null
          telegram_chat_id?: string
          telegram_token?: string
          updated_at?: string
          user_id?: string
          verifier_api_key?: string
        }
        Update: {
          ai_api_key?: string
          alert_email?: string
          auto_clean_bounces?: boolean
          booking_link?: string
          followup_enabled?: boolean
          followup_lookback_days?: number
          followup_max?: number
          followup_mode?: string
          followup_wait_days?: number
          history_limit?: number
          notify_email?: string | null
          offer?: string
          scraper_api_key?: string | null
          telegram_chat_id?: string
          telegram_token?: string
          updated_at?: string
          user_id?: string
          verifier_api_key?: string
        }
        Relationships: []
      }
      campaign_inboxes: {
        Row: {
          campaign_id: string
          inbox_id: string
          next_send_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          campaign_id: string
          inbox_id: string
          next_send_at?: string
          user_id?: string
        }
        Update: {
          campaign_id?: string
          inbox_id?: string
          next_send_at?: string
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
          variants: NonNullable<Json>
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
          variants?: NonNullable<Json>
          wait_days?: number
        }
        Update: {
          body?: string
          campaign_id?: string
          id?: string
          position?: number
          subject?: string
          user_id?: string
          variants?: NonNullable<Json>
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
          ab_auto_winner: boolean
          created_at: string
          days: number[]
          duration_minutes: number
          end_hour: number
          id: string
          interval_seconds: number
          max_gap: number
          min_gap: number
          name: string
          notified_state: string | null
          send_target: number | null
          skip_contacted: boolean
          start_hour: number
          state: string
          timezone: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          ab_auto_winner?: boolean
          created_at?: string
          days?: number[]
          duration_minutes?: number
          end_hour?: number
          id?: string
          interval_seconds?: number
          max_gap?: number
          min_gap?: number
          name: string
          notified_state?: string | null
          send_target?: number | null
          skip_contacted?: boolean
          start_hour?: number
          state?: string
          timezone?: string
          user_id?: string
        }
        Update: {
          ab_auto_winner?: boolean
          created_at?: string
          days?: number[]
          duration_minutes?: number
          end_hour?: number
          id?: string
          interval_seconds?: number
          max_gap?: number
          min_gap?: number
          name?: string
          notified_state?: string | null
          send_target?: number | null
          skip_contacted?: boolean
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
          verify_requested: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          user_id?: string
          verify_requested?: boolean
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          user_id?: string
          verify_requested?: boolean
        }
        Relationships: []
      }
      contacts: {
        Row: {
          company: string
          created_at: string
          custom_fields: NonNullable<Json>
          deal_value: number
          deep_checked_at: string | null
          email: string
          email_check: string | null
          first_name: string
          id: string
          last_name: string
          list_id: string
          notes: string
          stage: string
          status: string
          user_id: string
          website: string
        }
        ComputedFields: never
        Insert: {
          company?: string
          created_at?: string
          custom_fields?: NonNullable<Json>
          deal_value?: number
          deep_checked_at?: string | null
          email: string
          email_check?: string | null
          first_name?: string
          id?: string
          last_name?: string
          list_id: string
          notes?: string
          stage?: string
          status?: string
          user_id?: string
          website?: string
        }
        Update: {
          company?: string
          created_at?: string
          custom_fields?: NonNullable<Json>
          deal_value?: number
          deep_checked_at?: string | null
          email?: string
          email_check?: string | null
          first_name?: string
          id?: string
          last_name?: string
          list_id?: string
          notes?: string
          stage?: string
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
      domain_checks: {
        Row: {
          checked_at: string
          dns: string
          domain: string
          mx: string
          site: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          dns: string
          domain: string
          mx?: string
          site: string
        }
        Update: {
          checked_at?: string
          dns?: string
          domain?: string
          mx?: string
          site?: string
        }
        Relationships: []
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
          history_synced_at: string | null
          id: string
          imap_host: string
          imap_port: number
          imap_uid: number
          imap_validity: string | null
          last_checked_at: string | null
          limit_paused_until: string | null
          next_send_at: string
          paused_reason: string | null
          sender_name: string
          signature: string
          smtp_host: string
          smtp_port: number
          status: string
          user_id: string
          warmup_enabled: boolean
          warmup_max_per_day: number
          warmup_started_at: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          daily_limit?: number
          email: string
          error_message?: string | null
          history_synced_at?: string | null
          id?: string
          imap_host?: string
          imap_port?: number
          imap_uid?: number
          imap_validity?: string | null
          last_checked_at?: string | null
          limit_paused_until?: string | null
          next_send_at?: string
          paused_reason?: string | null
          sender_name: string
          signature?: string
          smtp_host?: string
          smtp_port?: number
          status?: string
          user_id?: string
          warmup_enabled?: boolean
          warmup_max_per_day?: number
          warmup_started_at?: string | null
        }
        Update: {
          active?: boolean
          created_at?: string
          daily_limit?: number
          email?: string
          error_message?: string | null
          history_synced_at?: string | null
          id?: string
          imap_host?: string
          imap_port?: number
          imap_uid?: number
          imap_validity?: string | null
          last_checked_at?: string | null
          limit_paused_until?: string | null
          next_send_at?: string
          paused_reason?: string | null
          sender_name?: string
          signature?: string
          smtp_host?: string
          smtp_port?: number
          status?: string
          user_id?: string
          warmup_enabled?: boolean
          warmup_max_per_day?: number
          warmup_started_at?: string | null
        }
        Relationships: []
      }
      lead_searches: {
        Row: {
          blocked: number
          checked: number
          country: string
          created_at: string
          found: number
          id: string
          keywords: string[]
          list_id: string | null
          locked_until: string
          niche: string
          note: string
          state: NonNullable<Json>
          status: string
          target: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          blocked?: number
          checked?: number
          country?: string
          created_at?: string
          found?: number
          id?: string
          keywords?: string[]
          list_id?: string | null
          locked_until?: string
          niche: string
          note?: string
          state?: NonNullable<Json>
          status?: string
          target: number
          updated_at?: string
          user_id: string
        }
        Update: {
          blocked?: number
          checked?: number
          country?: string
          created_at?: string
          found?: number
          id?: string
          keywords?: string[]
          list_id?: string | null
          locked_until?: string
          niche?: string
          note?: string
          state?: NonNullable<Json>
          status?: string
          target?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_searches_list_id_fkey"
            columns: ["list_id"]
            isOneToOne: false
            referencedRelation: "contact_lists"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_source: {
        Row: {
          blocks: NonNullable<Json>
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          blocks: NonNullable<Json>
          id: string
          updated_at?: string
        }
        Update: {
          blocks?: NonNullable<Json>
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      mailbox_leads: {
        Row: {
          ai_status: string
          ai_summary: string
          analyzed_at: string | null
          counterpart: string
          counterpart_name: string
          draft_at: string | null
          draft_body: string | null
          error: string | null
          followups_sent: number
          inbox_id: string
          last_followup_at: string | null
          last_from: string | null
          last_inbound_at: string | null
          last_outbound_at: string | null
          paused: boolean
          send_now: boolean
          subject: string
          thread_key: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          ai_status?: string
          ai_summary?: string
          analyzed_at?: string | null
          counterpart?: string
          counterpart_name?: string
          draft_at?: string | null
          draft_body?: string | null
          error?: string | null
          followups_sent?: number
          inbox_id: string
          last_followup_at?: string | null
          last_from?: string | null
          last_inbound_at?: string | null
          last_outbound_at?: string | null
          paused?: boolean
          send_now?: boolean
          subject?: string
          thread_key: string
          user_id: string
        }
        Update: {
          ai_status?: string
          ai_summary?: string
          analyzed_at?: string | null
          counterpart?: string
          counterpart_name?: string
          draft_at?: string | null
          draft_body?: string | null
          error?: string | null
          followups_sent?: number
          inbox_id?: string
          last_followup_at?: string | null
          last_from?: string | null
          last_inbound_at?: string | null
          last_outbound_at?: string | null
          paused?: boolean
          send_now?: boolean
          subject?: string
          thread_key?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mailbox_leads_inbox_id_fkey"
            columns: ["inbox_id"]
            isOneToOne: false
            referencedRelation: "inboxes"
            referencedColumns: ["id"]
          },
        ]
      }
      mailbox_messages: {
        Row: {
          body: string
          bounced_email: string | null
          counterpart: string
          counterpart_name: string
          created_at: string
          folder: string
          from_email: string
          from_name: string
          id: string
          in_reply_to: string | null
          inbox_id: string
          kind: string
          message_id: string | null
          notified_at: string | null
          references_header: string | null
          sent_at: string
          snippet: string
          subject: string
          thread_key: string
          to_emails: string
          uid: number | null
          unread: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string
          bounced_email?: string | null
          counterpart?: string
          counterpart_name?: string
          created_at?: string
          folder: string
          from_email?: string
          from_name?: string
          id?: string
          in_reply_to?: string | null
          inbox_id: string
          kind?: string
          message_id?: string | null
          notified_at?: string | null
          references_header?: string | null
          sent_at?: string
          snippet?: string
          subject?: string
          thread_key: string
          to_emails?: string
          uid?: number | null
          unread?: boolean
          user_id: string
        }
        Update: {
          body?: string
          bounced_email?: string | null
          counterpart?: string
          counterpart_name?: string
          created_at?: string
          folder?: string
          from_email?: string
          from_name?: string
          id?: string
          in_reply_to?: string | null
          inbox_id?: string
          kind?: string
          message_id?: string | null
          notified_at?: string | null
          references_header?: string | null
          sent_at?: string
          snippet?: string
          subject?: string
          thread_key?: string
          to_emails?: string
          uid?: number | null
          unread?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mailbox_messages_inbox_id_fkey"
            columns: ["inbox_id"]
            isOneToOne: false
            referencedRelation: "inboxes"
            referencedColumns: ["id"]
          },
        ]
      }
      mailbox_sync: {
        Row: {
          done: boolean
          error: string | null
          folder: string
          high_uid: number | null
          inbox_id: string
          low_uid: number | null
          mailbox_name: string | null
          stored: number
          synced_at: string | null
          total: number | null
          user_id: string
          validity: string | null
        }
        ComputedFields: never
        Insert: {
          done?: boolean
          error?: string | null
          folder: string
          high_uid?: number | null
          inbox_id: string
          low_uid?: number | null
          mailbox_name?: string | null
          stored?: number
          synced_at?: string | null
          total?: number | null
          user_id: string
          validity?: string | null
        }
        Update: {
          done?: boolean
          error?: string | null
          folder?: string
          high_uid?: number | null
          inbox_id?: string
          low_uid?: number | null
          mailbox_name?: string | null
          stored?: number
          synced_at?: string | null
          total?: number | null
          user_id?: string
          validity?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mailbox_sync_inbox_id_fkey"
            columns: ["inbox_id"]
            isOneToOne: false
            referencedRelation: "inboxes"
            referencedColumns: ["id"]
          },
        ]
      }
      mailbox_thread_index: {
        Row: {
          bounced_email: string | null
          counterpart: string | null
          counterpart_name: string | null
          has_auto: boolean
          has_bounce: boolean
          has_delay: boolean
          has_reply: boolean
          has_sent: boolean
          inbox_id: string
          last_at: string | null
          last_in_at: string | null
          messages: number
          search: string | null
          snippet: string | null
          subject: string | null
          thread_key: string
          unread: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          bounced_email?: string | null
          counterpart?: string | null
          counterpart_name?: string | null
          has_auto?: boolean
          has_bounce?: boolean
          has_delay?: boolean
          has_reply?: boolean
          has_sent?: boolean
          inbox_id: string
          last_at?: string | null
          last_in_at?: string | null
          messages?: number
          search?: string | null
          snippet?: string | null
          subject?: string | null
          thread_key: string
          unread?: number
          user_id: string
        }
        Update: {
          bounced_email?: string | null
          counterpart?: string | null
          counterpart_name?: string | null
          has_auto?: boolean
          has_bounce?: boolean
          has_delay?: boolean
          has_reply?: boolean
          has_sent?: boolean
          inbox_id?: string
          last_at?: string | null
          last_in_at?: string | null
          messages?: number
          search?: string | null
          snippet?: string | null
          subject?: string | null
          thread_key?: string
          unread?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mailbox_thread_index_inbox_id_fkey"
            columns: ["inbox_id"]
            isOneToOne: false
            referencedRelation: "inboxes"
            referencedColumns: ["id"]
          },
        ]
      }
      replies: {
        Row: {
          ai_category: string | null
          ai_summary: string | null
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
          ai_category?: string | null
          ai_summary?: string | null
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
          ai_category?: string | null
          ai_summary?: string | null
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
          variant: number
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
          variant?: number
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
          variant?: number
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
      stats_cache: {
        Row: {
          name: string
          updated_at: string
          user_id: string
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          name: string
          updated_at?: string
          user_id: string
          value: NonNullable<Json>
        }
        Update: {
          name?: string
          updated_at?: string
          user_id?: string
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      suppressions: {
        Row: {
          created_at: string
          id: string
          reason: string
          user_id: string
          value: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          reason?: string
          user_id?: string
          value: string
        }
        Update: {
          created_at?: string
          id?: string
          reason?: string
          user_id?: string
          value?: string
        }
        Relationships: []
      }
      templates: {
        Row: {
          body: string
          created_at: string
          id: string
          name: string
          subject: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          id?: string
          name: string
          subject?: string
          user_id?: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          name?: string
          subject?: string
          user_id?: string
        }
        Relationships: []
      }
      warmup_emails: {
        Row: {
          checked_at: string | null
          from_inbox: string
          id: string
          is_reply: boolean
          landed: string | null
          message_id: string
          replied: boolean
          reply_planned: boolean
          sent_at: string
          subject: string
          to_inbox: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string | null
          from_inbox: string
          id?: string
          is_reply?: boolean
          landed?: string | null
          message_id: string
          replied?: boolean
          reply_planned?: boolean
          sent_at?: string
          subject: string
          to_inbox: string
          user_id: string
        }
        Update: {
          checked_at?: string | null
          from_inbox?: string
          id?: string
          is_reply?: boolean
          landed?: string | null
          message_id?: string
          replied?: boolean
          reply_planned?: boolean
          sent_at?: string
          subject?: string
          to_inbox?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "warmup_emails_from_inbox_fkey"
            columns: ["from_inbox"]
            isOneToOne: false
            referencedRelation: "inboxes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "warmup_emails_to_inbox_fkey"
            columns: ["to_inbox"]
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
      ai_launch_campaign: {
        Args: { p_id: string; p_user: string }
        Returns: undefined
      }
      ai_save_campaign: {
        Args: { p_data: Json; p_user: string }
        Returns: string
      }
      campaign_insights: { Args: { p_campaign: string }; Returns: Json }
      claim_send: {
        Args: { p_enrollment: string; p_gap: number; p_inbox: string }
        Returns: boolean
      }
      claim_send_slot: {
        Args: { p_campaign: string; p_inbox: string }
        Returns: Json
      }
      complete_finished_campaigns: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      due_send_slots: {
        Args: { p_limit?: number }
        Returns: {
          campaign_id: string
          inbox_id: string
        }[]
      }
      inbox_health: {
        Args: Record<PropertyKey, never>
        Returns: {
          bounced_24h: number
          inbox_id: string
          sent_24h: number
          warm_inbox: number
          warm_spam: number
        }[]
      }
      is_app_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_workspace_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      launch_campaign: { Args: { p_id: string }; Returns: undefined }
      mailbox_is_reply: {
        Args: {
          p_folder: string
          p_from: string
          p_in_reply_to: string
          p_kind: string
          p_subject: string
        }
        Returns: boolean
      }
      mailbox_kind_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          auto: number
          bounces: number
          delays: number
          replies: number
        }[]
      }
      mailbox_lead_candidates: {
        Args: { p_limit: number }
        Returns: {
          inbox_id: string
          last_at: string
          thread_key: string
          user_id: string
        }[]
      }
      mailbox_lead_progress: {
        Args: Record<PropertyKey, never>
        Returns: {
          checked: number
          total: number
        }[]
      }
      mailbox_threads: {
        Args: {
          p_inbox?: string
          p_kind?: string
          p_limit?: number
          p_offset?: number
          p_search?: string
          p_unread?: boolean
        }
        Returns: {
          bounced_email: string
          counterpart: string
          counterpart_name: string
          has_auto: boolean
          has_bounce: boolean
          has_reply: boolean
          inbox_id: string
          last_at: string
          messages: number
          snippet: string
          subject: string
          thread_key: string
          unread: number
        }[]
      }
      message_totals: { Args: { p_user: string }; Returns: Json }
      message_totals_live: { Args: { p_user: string }; Returns: Json }
      refresh_mailbox_thread: {
        Args: { p_inbox: string; p_thread: string }
        Returns: undefined
      }
      save_campaign: { Args: { p_data: Json }; Returns: string }
      seconds_until_next_slot: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      signup_available: { Args: Record<PropertyKey, never>; Returns: boolean }
      take_ai_quota: { Args: { p_units: number }; Returns: number }
      verify_engine_token: { Args: { p_token: string }; Returns: boolean }
      workspace_counts: { Args: { p_user: string }; Returns: Json }
      workspace_counts_live: { Args: { p_user: string }; Returns: Json }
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
