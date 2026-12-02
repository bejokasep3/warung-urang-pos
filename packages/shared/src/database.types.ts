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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      app_settings: {
        Row: {
          key: string
          updated_at: string
          value: string
        }
        Insert: {
          key: string
          updated_at?: string
          value: string
        }
        Update: {
          key?: string
          updated_at?: string
          value?: string
        }
        Relationships: []
      }
      branches: {
        Row: {
          code: string
          created_at: string
          id: string
          is_active: boolean
          name: string
          warung_margin_pct: number
          webhook_secret: string | null
        }
        Insert: {
          code: string
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          warung_margin_pct?: number
          webhook_secret?: string | null
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          warung_margin_pct?: number
          webhook_secret?: string | null
        }
        Relationships: []
      }
      capital_movements: {
        Row: {
          amount: number
          branch_id: string
          created_at: string
          created_by: string | null
          id: string
          kind: Database["public"]["Enums"]["capital_kind"]
          note: string | null
          occurred_at: string
        }
        Insert: {
          amount: number
          branch_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind: Database["public"]["Enums"]["capital_kind"]
          note?: string | null
          occurred_at?: string
        }
        Update: {
          amount?: number
          branch_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["capital_kind"]
          note?: string | null
          occurred_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "capital_movements_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "capital_movements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_accounts: {
        Row: {
          balance: number
          branch_id: string
          id: string
          is_active: boolean
          kind: string
          segment: string
          updated_at: string
        }
        Insert: {
          balance?: number
          branch_id: string
          id?: string
          is_active?: boolean
          kind: string
          segment: string
          updated_at?: string
        }
        Update: {
          balance?: number
          branch_id?: string
          id?: string
          is_active?: boolean
          kind?: string
          segment?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_accounts_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_mutations: {
        Row: {
          account_id: string
          amount: number
          balance_after: number
          branch_id: string
          counter_kind: string | null
          created_at: string
          created_by: string | null
          id: string
          note: string | null
          ref_shift_id: string | null
          type: string
        }
        Insert: {
          account_id: string
          amount: number
          balance_after: number
          branch_id: string
          counter_kind?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          ref_shift_id?: string | null
          type: string
        }
        Update: {
          account_id?: string
          amount?: number
          balance_after?: number
          branch_id?: string
          counter_kind?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          ref_shift_id?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_mutations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "cash_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_mutations_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_mutations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_mutations_ref_shift_id_fkey"
            columns: ["ref_shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      deposit_mutations: {
        Row: {
          amount: number
          created_at: string
          id: string
          note: string | null
          source_id: string
          transaction_id: string | null
          type: Database["public"]["Enums"]["deposit_mutation_type"]
        }
        Insert: {
          amount: number
          created_at?: string
          id?: string
          note?: string | null
          source_id: string
          transaction_id?: string | null
          type: Database["public"]["Enums"]["deposit_mutation_type"]
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          note?: string | null
          source_id?: string
          transaction_id?: string | null
          type?: Database["public"]["Enums"]["deposit_mutation_type"]
        }
        Relationships: [
          {
            foreignKeyName: "deposit_mutations_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "deposit_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_mutations_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      deposit_sources: {
        Row: {
          balance: number
          branch_id: string | null
          created_at: string
          id: string
          is_active: boolean
          name: string
        }
        Insert: {
          balance?: number
          branch_id?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
        }
        Update: {
          balance?: number
          branch_id?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "deposit_sources_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      digiflazz_markup_rules: {
        Row: {
          created_at: string
          id: string
          markup: number
          max_price: number | null
          min_price: number
        }
        Insert: {
          created_at?: string
          id?: string
          markup: number
          max_price?: number | null
          min_price?: number
        }
        Update: {
          created_at?: string
          id?: string
          markup?: number
          max_price?: number | null
          min_price?: number
        }
        Relationships: []
      }
      digiflazz_orders: {
        Row: {
          attempt: number
          branch_id: string
          buyer_sku_code: string
          created_at: string
          customer_no: string
          id: string
          message: string | null
          price: number | null
          raw: Json | null
          rc: string | null
          ref_id: string
          sell_price: number
          shift_id: string | null
          sn: string | null
          staff_id: string | null
          status: string
          transaction_id: string
          updated_at: string
        }
        Insert: {
          attempt?: number
          branch_id: string
          buyer_sku_code: string
          created_at?: string
          customer_no: string
          id?: string
          message?: string | null
          price?: number | null
          raw?: Json | null
          rc?: string | null
          ref_id: string
          sell_price: number
          shift_id?: string | null
          sn?: string | null
          staff_id?: string | null
          status?: string
          transaction_id: string
          updated_at?: string
        }
        Update: {
          attempt?: number
          branch_id?: string
          buyer_sku_code?: string
          created_at?: string
          customer_no?: string
          id?: string
          message?: string | null
          price?: number | null
          raw?: Json | null
          rc?: string | null
          ref_id?: string
          sell_price?: number
          shift_id?: string | null
          sn?: string | null
          staff_id?: string | null
          status?: string
          transaction_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "digiflazz_orders_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "digiflazz_orders_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "digiflazz_orders_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "digiflazz_orders_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      digiflazz_products: {
        Row: {
          brand: string
          buyer_product_status: boolean
          buyer_sku_code: string
          category: string
          description: string | null
          end_cut_off: string | null
          is_enabled: boolean
          multi: boolean
          price: number
          product_name: string
          sell_price_override: number | null
          seller_name: string | null
          seller_product_status: boolean
          start_cut_off: string | null
          stock: number | null
          synced_at: string
          type: string
          unlimited_stock: boolean
        }
        Insert: {
          brand?: string
          buyer_product_status?: boolean
          buyer_sku_code: string
          category?: string
          description?: string | null
          end_cut_off?: string | null
          is_enabled?: boolean
          multi?: boolean
          price?: number
          product_name: string
          sell_price_override?: number | null
          seller_name?: string | null
          seller_product_status?: boolean
          start_cut_off?: string | null
          stock?: number | null
          synced_at?: string
          type?: string
          unlimited_stock?: boolean
        }
        Update: {
          brand?: string
          buyer_product_status?: boolean
          buyer_sku_code?: string
          category?: string
          description?: string | null
          end_cut_off?: string | null
          is_enabled?: boolean
          multi?: boolean
          price?: number
          product_name?: string
          sell_price_override?: number | null
          seller_name?: string | null
          seller_product_status?: boolean
          start_cut_off?: string | null
          stock?: number | null
          synced_at?: string
          type?: string
          unlimited_stock?: boolean
        }
        Relationships: []
      }
      fee_tiers: {
        Row: {
          created_at: string
          fee: number
          id: string
          max_amount: number | null
          min_amount: number
          product_id: string
        }
        Insert: {
          created_at?: string
          fee?: number
          id?: string
          max_amount?: number | null
          min_amount?: number
          product_id: string
        }
        Update: {
          created_at?: string
          fee?: number
          id?: string
          max_amount?: number | null
          min_amount?: number
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fee_tiers_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      konter_contacts: {
        Row: {
          branch_id: string
          brand: string | null
          category: string
          created_at: string
          customer_no: string
          id: string
          label: string | null
          last_used_at: string
          use_count: number
        }
        Insert: {
          branch_id: string
          brand?: string | null
          category: string
          created_at?: string
          customer_no: string
          id?: string
          label?: string | null
          last_used_at?: string
          use_count?: number
        }
        Update: {
          branch_id?: string
          brand?: string | null
          category?: string
          created_at?: string
          customer_no?: string
          id?: string
          label?: string | null
          last_used_at?: string
          use_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "konter_contacts_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      product_options: {
        Row: {
          amount: number
          cost: number
          created_at: string
          id: string
          is_active: boolean
          label: string
          price: number
          product_id: string
          sort: number
        }
        Insert: {
          amount?: number
          cost?: number
          created_at?: string
          id?: string
          is_active?: boolean
          label: string
          price?: number
          product_id: string
          sort?: number
        }
        Update: {
          amount?: number
          cost?: number
          created_at?: string
          id?: string
          is_active?: boolean
          label?: string
          price?: number
          product_id?: string
          sort?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_options_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          balance_effect: string
          branch_id: string | null
          category: string | null
          cost: number
          created_at: string
          deposit_source_id: string | null
          id: string
          is_active: boolean
          name: string
          price: number
          pricing_mode: Database["public"]["Enums"]["pricing_mode"]
          stock_qty: number | null
          type: Database["public"]["Enums"]["product_type"]
        }
        Insert: {
          balance_effect?: string
          branch_id?: string | null
          category?: string | null
          cost?: number
          created_at?: string
          deposit_source_id?: string | null
          id?: string
          is_active?: boolean
          name: string
          price?: number
          pricing_mode?: Database["public"]["Enums"]["pricing_mode"]
          stock_qty?: number | null
          type?: Database["public"]["Enums"]["product_type"]
        }
        Update: {
          balance_effect?: string
          branch_id?: string | null
          category?: string | null
          cost?: number
          created_at?: string
          deposit_source_id?: string | null
          id?: string
          is_active?: boolean
          name?: string
          price?: number
          pricing_mode?: Database["public"]["Enums"]["pricing_mode"]
          stock_qty?: number | null
          type?: Database["public"]["Enums"]["product_type"]
        }
        Relationships: [
          {
            foreignKeyName: "products_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_deposit_source_id_fkey"
            columns: ["deposit_source_id"]
            isOneToOne: false
            referencedRelation: "deposit_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          branch_id: string | null
          created_at: string
          display_name: string
          id: string
          is_active: boolean
          role: Database["public"]["Enums"]["user_role"]
          username: string
        }
        Insert: {
          branch_id?: string | null
          created_at?: string
          display_name: string
          id: string
          is_active?: boolean
          role?: Database["public"]["Enums"]["user_role"]
          username: string
        }
        Update: {
          branch_id?: string | null
          created_at?: string
          display_name?: string
          id?: string
          is_active?: boolean
          role?: Database["public"]["Enums"]["user_role"]
          username?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      setoran: {
        Row: {
          amount: number
          branch_id: string
          created_at: string
          created_by: string | null
          deposit_note: string | null
          deposited_at: string | null
          id: string
          note: string | null
          occurred_at: string
          segment: string
          status: string
        }
        Insert: {
          amount: number
          branch_id: string
          created_at?: string
          created_by?: string | null
          deposit_note?: string | null
          deposited_at?: string | null
          id?: string
          note?: string | null
          occurred_at?: string
          segment: string
          status?: string
        }
        Update: {
          amount?: number
          branch_id?: string
          created_at?: string
          created_by?: string | null
          deposit_note?: string | null
          deposited_at?: string | null
          id?: string
          note?: string | null
          occurred_at?: string
          segment?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "setoran_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "setoran_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_wallet_counts: {
        Row: {
          branch_id: string
          counted_balance: number
          created_at: string
          expected_balance: number
          id: string
          shift_id: string
          source_id: string
          variance: number
        }
        Insert: {
          branch_id: string
          counted_balance: number
          created_at?: string
          expected_balance: number
          id?: string
          shift_id: string
          source_id: string
          variance: number
        }
        Update: {
          branch_id?: string
          counted_balance?: number
          created_at?: string
          expected_balance?: number
          id?: string
          shift_id?: string
          source_id?: string
          variance?: number
        }
        Relationships: [
          {
            foreignKeyName: "shift_wallet_counts_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_wallet_counts_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_wallet_counts_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "deposit_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      shifts: {
        Row: {
          attendance_photo_path: string | null
          branch_id: string | null
          cash_variance: number | null
          cash_variance_warung: number | null
          closing_cash: number | null
          closing_cash_warung: number | null
          created_at: string
          ended_at: string | null
          expected_cash: number | null
          expected_cash_warung: number | null
          expense_konter: number
          expense_warung: number
          id: string
          opening_cash: number
          opening_cash_warung: number
          staff_id: string
          started_at: string
          status: Database["public"]["Enums"]["shift_status"]
        }
        Insert: {
          attendance_photo_path?: string | null
          branch_id?: string | null
          cash_variance?: number | null
          cash_variance_warung?: number | null
          closing_cash?: number | null
          closing_cash_warung?: number | null
          created_at?: string
          ended_at?: string | null
          expected_cash?: number | null
          expected_cash_warung?: number | null
          expense_konter?: number
          expense_warung?: number
          id?: string
          opening_cash?: number
          opening_cash_warung?: number
          staff_id: string
          started_at?: string
          status?: Database["public"]["Enums"]["shift_status"]
        }
        Update: {
          attendance_photo_path?: string | null
          branch_id?: string | null
          cash_variance?: number | null
          cash_variance_warung?: number | null
          closing_cash?: number | null
          closing_cash_warung?: number | null
          created_at?: string
          ended_at?: string | null
          expected_cash?: number | null
          expected_cash_warung?: number | null
          expense_konter?: number
          expense_warung?: number
          id?: string
          opening_cash?: number
          opening_cash_warung?: number
          staff_id?: string
          started_at?: string
          status?: Database["public"]["Enums"]["shift_status"]
        }
        Relationships: [
          {
            foreignKeyName: "shifts_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_batch_consumptions: {
        Row: {
          batch_id: string
          created_at: string
          id: string
          qty: number
          transaction_item_id: string
          unit_cost: number
        }
        Insert: {
          batch_id: string
          created_at?: string
          id?: string
          qty: number
          transaction_item_id: string
          unit_cost: number
        }
        Update: {
          batch_id?: string
          created_at?: string
          id?: string
          qty?: number
          transaction_item_id?: string
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "stock_batch_consumptions_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "stock_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_batch_consumptions_transaction_item_id_fkey"
            columns: ["transaction_item_id"]
            isOneToOne: false
            referencedRelation: "transaction_items"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_batches: {
        Row: {
          branch_id: string
          created_at: string
          created_by: string | null
          id: string
          note: string | null
          product_id: string
          qty_received: number
          qty_remaining: number
          unit_cost: number
        }
        Insert: {
          branch_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          product_id: string
          qty_received: number
          qty_remaining: number
          unit_cost: number
        }
        Update: {
          branch_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          product_id?: string
          qty_received?: number
          qty_remaining?: number
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "stock_batches_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_batches_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      transaction_items: {
        Row: {
          created_at: string
          id: string
          product_id: string | null
          product_name: string
          qty: number
          stock_applied: boolean
          transaction_id: string
          unit_cost: number
          unit_price: number
        }
        Insert: {
          created_at?: string
          id?: string
          product_id?: string | null
          product_name: string
          qty?: number
          stock_applied?: boolean
          transaction_id: string
          unit_cost?: number
          unit_price?: number
        }
        Update: {
          created_at?: string
          id?: string
          product_id?: string | null
          product_name?: string
          qty?: number
          stock_applied?: boolean
          transaction_id?: string
          unit_cost?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "transaction_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transaction_items_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      transactions: {
        Row: {
          branch_id: string | null
          created_at: string
          customer_ref: string | null
          id: string
          note: string | null
          payment_method: Database["public"]["Enums"]["payment_method"]
          segment: string
          shift_id: string | null
          source: Database["public"]["Enums"]["tx_source"]
          source_id: string | null
          staff_id: string | null
          status: Database["public"]["Enums"]["tx_status"]
          total: number
        }
        Insert: {
          branch_id?: string | null
          created_at?: string
          customer_ref?: string | null
          id?: string
          note?: string | null
          payment_method?: Database["public"]["Enums"]["payment_method"]
          segment?: string
          shift_id?: string | null
          source?: Database["public"]["Enums"]["tx_source"]
          source_id?: string | null
          staff_id?: string | null
          status?: Database["public"]["Enums"]["tx_status"]
          total?: number
        }
        Update: {
          branch_id?: string | null
          created_at?: string
          customer_ref?: string | null
          id?: string
          note?: string | null
          payment_method?: Database["public"]["Enums"]["payment_method"]
          segment?: string
          shift_id?: string | null
          source?: Database["public"]["Enums"]["tx_source"]
          source_id?: string | null
          staff_id?: string | null
          status?: Database["public"]["Enums"]["tx_status"]
          total?: number
        }
        Relationships: [
          {
            foreignKeyName: "transactions_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "deposit_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_statement_lines: {
        Row: {
          amount: number
          branch_id: string
          counterparty: string | null
          created_at: string
          description: string | null
          id: string
          is_edited: boolean
          kind: string | null
          match_status: string
          matched_mutation_id: string | null
          occurred_at: string | null
          raw: string | null
          statement_id: string
        }
        Insert: {
          amount: number
          branch_id: string
          counterparty?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_edited?: boolean
          kind?: string | null
          match_status?: string
          matched_mutation_id?: string | null
          occurred_at?: string | null
          raw?: string | null
          statement_id: string
        }
        Update: {
          amount?: number
          branch_id?: string
          counterparty?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_edited?: boolean
          kind?: string | null
          match_status?: string
          matched_mutation_id?: string | null
          occurred_at?: string | null
          raw?: string | null
          statement_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wallet_statement_lines_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_statement_lines_matched_mutation_id_fkey"
            columns: ["matched_mutation_id"]
            isOneToOne: false
            referencedRelation: "deposit_mutations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_statement_lines_statement_id_fkey"
            columns: ["statement_id"]
            isOneToOne: false
            referencedRelation: "wallet_statements"
            referencedColumns: ["id"]
          },
        ]
      }
      wallet_statements: {
        Row: {
          branch_id: string
          closing_balance: number | null
          created_at: string
          created_by: string | null
          id: string
          note: string | null
          opening_balance: number | null
          period_month: number
          period_year: number
          source_id: string
          updated_at: string
        }
        Insert: {
          branch_id: string
          closing_balance?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          opening_balance?: number | null
          period_month: number
          period_year: number
          source_id: string
          updated_at?: string
        }
        Update: {
          branch_id?: string
          closing_balance?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          opening_balance?: number | null
          period_month?: number
          period_year?: number
          source_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "wallet_statements_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_statements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wallet_statements_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "deposit_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_events: {
        Row: {
          branch_id: string | null
          created_at: string
          error: string | null
          id: string
          matched_rule_id: string | null
          parsed_amount: number | null
          payload_hash: string | null
          payload_text: string | null
          raw_payload: Json
          status: Database["public"]["Enums"]["webhook_event_status"]
          transaction_id: string | null
        }
        Insert: {
          branch_id?: string | null
          created_at?: string
          error?: string | null
          id?: string
          matched_rule_id?: string | null
          parsed_amount?: number | null
          payload_hash?: string | null
          payload_text?: string | null
          raw_payload: Json
          status?: Database["public"]["Enums"]["webhook_event_status"]
          transaction_id?: string | null
        }
        Update: {
          branch_id?: string | null
          created_at?: string
          error?: string | null
          id?: string
          matched_rule_id?: string | null
          parsed_amount?: number | null
          payload_hash?: string | null
          payload_text?: string | null
          raw_payload?: Json
          status?: Database["public"]["Enums"]["webhook_event_status"]
          transaction_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "webhook_events_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhook_events_matched_rule_id_fkey"
            columns: ["matched_rule_id"]
            isOneToOne: false
            referencedRelation: "webhook_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhook_events_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_rules: {
        Row: {
          branch_id: string
          created_at: string
          id: string
          is_active: boolean
          name: string
          pattern: string
          payment_method: Database["public"]["Enums"]["payment_method"]
          priority: number
          product_id: string
        }
        Insert: {
          branch_id: string
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          pattern: string
          payment_method?: Database["public"]["Enums"]["payment_method"]
          priority?: number
          product_id: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          pattern?: string
          payment_method?: Database["public"]["Enums"]["payment_method"]
          priority?: number
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_rules_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhook_rules_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      digiflazz_products_priced: {
        Row: {
          brand: string
          buyer_product_status: boolean
          buyer_sku_code: string
          category: string
          description: string | null
          end_cut_off: string | null
          is_enabled: boolean
          multi: boolean
          price: number
          product_name: string
          sell_price: number
          sell_price_override: number | null
          seller_name: string | null
          seller_product_status: boolean
          start_cut_off: string | null
          stock: number | null
          synced_at: string
          type: string
          unlimited_stock: boolean
        }
        Relationships: []
      }
    }
    Functions: {
      _apply_item_stock: { Args: { p_item_id: string }; Returns: undefined }
      _cash_move: {
        Args: {
          p_branch: string
          p_counter?: string
          p_delta: number
          p_kind: string
          p_note?: string
          p_segment: string
          p_shift?: string
          p_type: string
        }
        Returns: number
      }
      _consume_stock_fifo: { Args: { p_item_id: string }; Returns: undefined }
      _ensure_opening_batch: {
        Args: { p_product_id: string }
        Returns: undefined
      }
      _restore_stock_fifo: { Args: { p_item_id: string }; Returns: undefined }
      _reverse_item_stock: { Args: { p_item_id: string }; Returns: undefined }
      _sync_product_stock: {
        Args: { p_product_id: string }
        Returns: undefined
      }
      add_stock_batch: {
        Args: {
          p_note?: string
          p_product_id: string
          p_qty: number
          p_unit_cost: number
        }
        Returns: string
      }
      adjust_cash: {
        Args: {
          p_amount: number
          p_branch: string
          p_kind: string
          p_mode?: string
          p_note?: string
          p_segment: string
        }
        Returns: number
      }
      adjust_deposit: {
        Args: {
          p_amount: number
          p_note?: string
          p_source_id: string
          p_type: Database["public"]["Enums"]["deposit_mutation_type"]
        }
        Returns: undefined
      }
      adjust_qris: {
        Args: {
          p_amount: number
          p_branch: string
          p_note?: string
          p_type: string
        }
        Returns: number
      }
      admin_update_shift: {
        Args: {
          p_closing_cash: number
          p_closing_cash_warung: number
          p_expense_konter: number
          p_expense_warung: number
          p_opening_cash: number
          p_opening_cash_warung: number
          p_shift_id: string
        }
        Returns: {
          attendance_photo_path: string | null
          branch_id: string | null
          cash_variance: number | null
          cash_variance_warung: number | null
          closing_cash: number | null
          closing_cash_warung: number | null
          created_at: string
          ended_at: string | null
          expected_cash: number | null
          expected_cash_warung: number | null
          expense_konter: number
          expense_warung: number
          id: string
          opening_cash: number
          opening_cash_warung: number
          staff_id: string
          started_at: string
          status: Database["public"]["Enums"]["shift_status"]
        }
      }
      assign_pending_transaction: {
        Args: { p_product_id: string; p_qty?: number; p_tx_id: string }
        Returns: {
          branch_id: string | null
          created_at: string
          customer_ref: string | null
          id: string
          note: string | null
          payment_method: Database["public"]["Enums"]["payment_method"]
          segment: string
          shift_id: string | null
          source: Database["public"]["Enums"]["tx_source"]
          source_id: string | null
          staff_id: string | null
          status: Database["public"]["Enums"]["tx_status"]
          total: number
        }
      }
      branch_overview: {
        Args: { p_from: string; p_to: string }
        Returns: {
          active_days: number
          active_shift_count: number
          branch_code: string
          branch_id: string
          branch_name: string
          konter_revenue: number
          net_profit: number
          pending_count: number
          revenue: number
          tx_count: number
          wallet_balance: number
          warung_revenue: number
        }[]
      }
      branch_warung_stats: {
        Args: { p_from: string; p_to: string }
        Returns: {
          branch_code: string
          branch_id: string
          branch_name: string
          warung_active_days: number
          warung_day_max: number
          warung_day_min: number
          warung_revenue: number
        }[]
      }
      calc_fee: {
        Args: { p_amount: number; p_product_id: string }
        Returns: number
      }
      cash_book_monthly: {
        Args: {
          p_branch_id?: string
          p_month: number
          p_segment: string
          p_year: number
        }
        Returns: {
          cash_in: number
          cash_out: number
          closing: number
          day: string
          opening: number
        }[]
      }
      close_shift: {
        Args: {
          p_closing_cash: number
          p_closing_cash_warung?: number
          p_expense_konter?: number
          p_expense_warung?: number
          p_shift_id: string
          p_wallet_counts?: Json
        }
        Returns: {
          attendance_photo_path: string | null
          branch_id: string | null
          cash_variance: number | null
          cash_variance_warung: number | null
          closing_cash: number | null
          closing_cash_warung: number | null
          created_at: string
          ended_at: string | null
          expected_cash: number | null
          expected_cash_warung: number | null
          expense_konter: number
          expense_warung: number
          id: string
          opening_cash: number
          opening_cash_warung: number
          staff_id: string
          started_at: string
          status: Database["public"]["Enums"]["shift_status"]
        }
      }
      create_digiflazz_sale: {
        Args: {
          p_buyer_sku_code: string
          p_customer_no: string
          p_est_cost: number
          p_payment: Database["public"]["Enums"]["payment_method"]
          p_product_name: string
          p_ref_id: string
          p_retry_transaction_id?: string
          p_sell_price: number
          p_staff_id: string
        }
        Returns: Json
      }
      create_sale: {
        Args: {
          p_amount?: number
          p_cost?: number
          p_customer_ref?: string
          p_note?: string
          p_option_id?: string
          p_payment?: Database["public"]["Enums"]["payment_method"]
          p_price?: number
          p_product_id: string
          p_qty?: number
          p_source_id?: string
        }
        Returns: {
          branch_id: string | null
          created_at: string
          customer_ref: string | null
          id: string
          note: string | null
          payment_method: Database["public"]["Enums"]["payment_method"]
          segment: string
          shift_id: string | null
          source: Database["public"]["Enums"]["tx_source"]
          source_id: string | null
          staff_id: string | null
          status: Database["public"]["Enums"]["tx_status"]
          total: number
        }
      }
      current_branch: { Args: Record<PropertyKey, never>; Returns: string }
      digiflazz_saldo: { Args: Record<PropertyKey, never>; Returns: Json }
      delete_manual_mutation: {
        Args: { p_mutation_id: string }
        Returns: undefined
      }
      edit_sale: {
        Args: {
          p_amount?: number
          p_cost?: number
          p_customer_ref?: string
          p_note?: string
          p_option_id?: string
          p_payment?: Database["public"]["Enums"]["payment_method"]
          p_price?: number
          p_product_id: string
          p_qty?: number
          p_source_id?: string
          p_tx_id: string
        }
        Returns: {
          branch_id: string | null
          created_at: string
          customer_ref: string | null
          id: string
          note: string | null
          payment_method: Database["public"]["Enums"]["payment_method"]
          segment: string
          shift_id: string | null
          source: Database["public"]["Enums"]["tx_source"]
          source_id: string | null
          staff_id: string | null
          status: Database["public"]["Enums"]["tx_status"]
          total: number
        }
      }
      fund_emoney: {
        Args: { p_amount: number; p_note?: string; p_source_id: string }
        Returns: undefined
      }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_super_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      konter_capital_overview: {
        Args: { p_branch_id?: string }
        Returns: {
          aset_dompet: number
          aset_tunai: number
          aset_voucher: number
          laba_konter: number
          modal_awal: number
          modal_awal_date: string
          total_injeksi: number
          total_prive: number
        }[]
      }
      reconcile_apply_correction: {
        Args: {
          p_amount: number
          p_branch_id: string
          p_note?: string
          p_occurred_at: string
          p_source_id: string
        }
        Returns: string
      }
      record_transfer: {
        Args: {
          p_amount: number
          p_branch: string
          p_from: string
          p_note?: string
          p_to: string
        }
        Returns: undefined
      }
      regenerate_branch_webhook_secret: {
        Args: { p_branch_id: string }
        Returns: string
      }
      report_monthly: {
        Args: { p_branch_id?: string; p_month: number; p_year: number }
        Returns: {
          day: string
          konter_closing: number
          konter_expense: number
          konter_omset: number
          konter_opening: number
          konter_profit: number
          konter_setoran: number
          konter_tx: number
          warung_closing: number
          warung_expense: number
          warung_omset: number
          warung_opening: number
          warung_setoran: number
          warung_tx: number
        }[]
      }
      resolve_pending_as_deposit: {
        Args: {
          p_amount: number
          p_note?: string
          p_source_id: string
          p_tx_id: string
        }
        Returns: undefined
      }
      revenue_series: {
        Args: { p_branch_id?: string; p_from: string; p_to: string }
        Returns: {
          day: string
          net_profit: number
          revenue: number
          tx_count: number
        }[]
      }
      save_wallet_reconciliation: {
        Args: {
          p_branch_id: string
          p_closing: number
          p_lines?: Json
          p_month: number
          p_note: string
          p_opening: number
          p_source_id: string
          p_year: number
        }
        Returns: string
      }
      segment_summary: {
        Args: { p_branch_id?: string; p_from: string; p_to: string }
        Returns: {
          net_profit: number
          revenue: number
          segment: string
          tx_count: number
        }[]
      }
      set_opening_brankas: {
        Args: {
          p_amount: number
          p_branch: string
          p_note?: string
          p_segment: string
        }
        Returns: number
      }
      set_warung_margin: {
        Args: { p_branch_id: string; p_pct: number }
        Returns: undefined
      }
      setoran_transit_overview: {
        Args: { p_branch_id?: string }
        Returns: {
          held_count: number
          held_total: number
          last_deposit_at: string
        }[]
      }
      shift_leaderboard: {
        Args: { p_branch_id?: string; p_from: string; p_to: string }
        Returns: {
          display_name: string
          shift_count: number
          staff_id: string
          total_minutes: number
          total_sales: number
          total_tx: number
        }[]
      }
      staff_brankas_to_laci: {
        Args: {
          p_amount: number
          p_note?: string
          p_segment: string
        }
        Returns: undefined
      }
      staff_topup_deposit_from_cash: {
        Args: {
          p_amount: number
          p_cash_kind: string
          p_fee?: number
          p_to_source_id: string
        }
        Returns: undefined
      }
      staff_transfer_deposit: {
        Args: {
          p_amount: number
          p_fee?: number
          p_from_source_id: string
          p_to_source_id: string
        }
        Returns: undefined
      }
      start_shift: {
        Args: {
          p_opening_cash: number
          p_opening_cash_warung?: number
          p_photo_path: string
          p_branch_id?: string
        }
        Returns: {
          attendance_photo_path: string | null
          branch_id: string | null
          cash_variance: number | null
          cash_variance_warung: number | null
          closing_cash: number | null
          closing_cash_warung: number | null
          created_at: string
          ended_at: string | null
          expected_cash: number | null
          expected_cash_warung: number | null
          expense_konter: number
          expense_warung: number
          id: string
          opening_cash: number
          opening_cash_warung: number
          staff_id: string
          started_at: string
          status: Database["public"]["Enums"]["shift_status"]
        }
      }
      treasury_overview: {
        Args: { p_branch_id?: string }
        Returns: {
          balance: number
          kind: string
          label: string
          segment: string
          updated_at: string
        }[]
      }
      void_digiflazz_transaction: {
        Args: { p_tx_id: string }
        Returns: {
          branch_id: string | null
          created_at: string
          customer_ref: string | null
          id: string
          note: string | null
          payment_method: Database["public"]["Enums"]["payment_method"]
          segment: string
          shift_id: string | null
          source: Database["public"]["Enums"]["tx_source"]
          source_id: string | null
          staff_id: string | null
          status: Database["public"]["Enums"]["tx_status"]
          total: number
        }
      }
      void_transaction: {
        Args: { p_tx_id: string }
        Returns: {
          branch_id: string | null
          created_at: string
          customer_ref: string | null
          id: string
          note: string | null
          payment_method: Database["public"]["Enums"]["payment_method"]
          segment: string
          shift_id: string | null
          source: Database["public"]["Enums"]["tx_source"]
          source_id: string | null
          staff_id: string | null
          status: Database["public"]["Enums"]["tx_status"]
          total: number
        }
      }
    }
    Enums: {
      capital_kind: "baseline" | "injeksi" | "prive" | "adjust"
      deposit_mutation_type: "topup" | "sale" | "adjustment" | "refund"
      payment_method: "cash" | "transfer" | "emoney" | "other"
      pricing_mode: "fixed" | "open_amount" | "preset"
      product_type: "physical" | "digital"
      shift_status: "active" | "closed"
      tx_source: "manual" | "webhook" | "digiflazz"
      tx_status: "confirmed" | "pending_review" | "voided"
      user_role: "admin" | "staff" | "owner"
      webhook_event_status: "matched" | "unmatched" | "ignored"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      capital_kind: ["baseline", "injeksi", "prive", "adjust"],
      deposit_mutation_type: ["topup", "sale", "adjustment", "refund"],
      payment_method: ["cash", "transfer", "emoney", "other"],
      pricing_mode: ["fixed", "open_amount", "preset"],
      product_type: ["physical", "digital"],
      shift_status: ["active", "closed"],
      tx_source: ["manual", "webhook", "digiflazz"],
      tx_status: ["confirmed", "pending_review", "voided"],
      user_role: ["admin", "staff", "owner"],
      webhook_event_status: ["matched", "unmatched", "ignored"],
    },
  },
} as const
