import { createClient } from "./supabase/client"

export const supabase = {
  get client() {
    return createClient()
  },
}
