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
      answers: {
        Row: {
          answer_number: number | null
          answer_text: string | null
          answered_at: string
          bluff_choice_id: string | null
          choice_index: number | null
          fooled_count: number
          id: string
          is_correct: boolean | null
          judge_reason: string | null
          player_id: string
          points_awarded: number
          question_id: string
          response_ms: number | null
          room_id: string
        }
        ComputedFields: never
        Insert: {
          answer_number?: number | null
          answer_text?: string | null
          answered_at?: string
          bluff_choice_id?: string | null
          choice_index?: number | null
          fooled_count?: number
          id?: string
          is_correct?: boolean | null
          judge_reason?: string | null
          player_id: string
          points_awarded?: number
          question_id: string
          response_ms?: number | null
          room_id: string
        }
        Update: {
          answer_number?: number | null
          answer_text?: string | null
          answered_at?: string
          bluff_choice_id?: string | null
          choice_index?: number | null
          fooled_count?: number
          id?: string
          is_correct?: boolean | null
          judge_reason?: string | null
          player_id?: string
          points_awarded?: number
          question_id?: string
          response_ms?: number | null
          room_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "answers_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "answers_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "answers_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      bluffs: {
        Row: {
          bluff_text: string
          created_at: string
          id: string
          player_id: string
          question_id: string
          room_id: string
        }
        ComputedFields: never
        Insert: {
          bluff_text: string
          created_at?: string
          id?: string
          player_id: string
          question_id: string
          room_id: string
        }
        Update: {
          bluff_text?: string
          created_at?: string
          id?: string
          player_id?: string
          question_id?: string
          room_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bluffs_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bluffs_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bluffs_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      players: {
        Row: {
          avatar: string
          id: string
          joined_at: string
          nickname: string
          room_id: string
          score: number
          session_token: string
          streak: number
        }
        ComputedFields: never
        Insert: {
          avatar?: string
          id?: string
          joined_at?: string
          nickname: string
          room_id: string
          score?: number
          session_token?: string
          streak?: number
        }
        Update: {
          avatar?: string
          id?: string
          joined_at?: string
          nickname?: string
          room_id?: string
          score?: number
          session_token?: string
          streak?: number
        }
        Relationships: [
          {
            foreignKeyName: "players_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      questions: {
        Row: {
          config: NonNullable<Json>
          correct_index: number | null
          fun_fact: string | null
          id: string
          options: Json | null
          position: number
          prompt: string
          question_type: string
          quiz_id: string
          time_limit_sec: number
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          correct_index?: number | null
          fun_fact?: string | null
          id?: string
          options?: Json | null
          position: number
          prompt: string
          question_type?: string
          quiz_id: string
          time_limit_sec?: number
        }
        Update: {
          config?: NonNullable<Json>
          correct_index?: number | null
          fun_fact?: string | null
          id?: string
          options?: Json | null
          position?: number
          prompt?: string
          question_type?: string
          quiz_id?: string
          time_limit_sec?: number
        }
        Relationships: [
          {
            foreignKeyName: "questions_quiz_id_fkey"
            columns: ["quiz_id"]
            isOneToOne: false
            referencedRelation: "quizzes"
            referencedColumns: ["id"]
          },
        ]
      }
      quizzes: {
        Row: {
          created_at: string
          id: string
          owner_id: string | null
          settings: NonNullable<Json>
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          owner_id?: string | null
          settings?: NonNullable<Json>
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          owner_id?: string | null
          settings?: NonNullable<Json>
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      rooms: {
        Row: {
          bluff_choices: Json | null
          code: string
          created_at: string
          current_question_index: number
          host_commentary: string | null
          host_secret: string
          id: string
          question_started_at: string | null
          quiz_id: string
          status: string
          time_extension_sec: number
        }
        ComputedFields: never
        Insert: {
          bluff_choices?: Json | null
          code: string
          created_at?: string
          current_question_index?: number
          host_commentary?: string | null
          host_secret?: string
          id?: string
          question_started_at?: string | null
          quiz_id: string
          status?: string
          time_extension_sec?: number
        }
        Update: {
          bluff_choices?: Json | null
          code?: string
          created_at?: string
          current_question_index?: number
          host_commentary?: string | null
          host_secret?: string
          id?: string
          question_started_at?: string | null
          quiz_id?: string
          status?: string
          time_extension_sec?: number
        }
        Relationships: [
          {
            foreignKeyName: "rooms_quiz_id_fkey"
            columns: ["quiz_id"]
            isOneToOne: false
            referencedRelation: "quizzes"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      apply_reveal_scores: {
        Args: {
          p_answer_updates: Json
          p_expected_statuses: string[]
          p_host_commentary?: string
          p_player_deltas: Json
          p_question_id: string
          p_room_id: string
        }
        Returns: boolean
      }
      override_answer_judgment: {
        Args: {
          p_new_is_correct: boolean
          p_new_points: number
          p_player_id: string
          p_question_id: string
          p_reason?: string
          p_room_id: string
        }
        Returns: Json
      }
      record_answer_atomic: {
        Args: {
          p_answer_number?: number
          p_answer_text?: string
          p_answered_at?: string
          p_bluff_choice_id?: string
          p_choice_index?: number
          p_expected_status: string
          p_is_correct?: boolean
          p_player_id: string
          p_points_awarded?: number
          p_question_id: string
          p_response_ms?: number
          p_room_id: string
        }
        Returns: string
      }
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
