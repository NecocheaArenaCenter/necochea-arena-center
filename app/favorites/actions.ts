"use server";

import { revalidatePath } from "next/cache";
import { getCurrentProfile } from "@/lib/auth/session";
import { getDatabase } from "@/lib/db/client";

export async function toggleGameFavoriteAction(formData: FormData) {
  const profile = await getCurrentProfile();
  if (!profile) {
    throw new Error("Iniciá sesión para administrar tus juegos favoritos.");
  }

  const gameId = formData.get("gameId");
  if (typeof gameId !== "string" || !/^[a-z0-9-]{1,80}$/.test(gameId)) {
    throw new Error("El identificador del juego no es válido.");
  }

  const database = getDatabase();
  const transaction = await database.transaction("write");
  try {
    const game = await transaction.execute({
      sql: "SELECT id FROM games WHERE id = ? AND is_active = 1",
      args: [gameId],
    });
    if (game.rows.length === 0) {
      throw new Error("El juego seleccionado no está disponible.");
    }

    const favorite = await transaction.execute({
      sql: "SELECT 1 FROM game_favorites WHERE profile_id = ? AND game_id = ?",
      args: [profile.id, gameId],
    });
    if (favorite.rows.length > 0) {
      await transaction.execute({
        sql: "DELETE FROM game_favorites WHERE profile_id = ? AND game_id = ?",
        args: [profile.id, gameId],
      });
    } else {
      await transaction.execute({
        sql: "INSERT INTO game_favorites (profile_id, game_id, created_at) VALUES (?, ?, ?)",
        args: [profile.id, gameId, new Date().toISOString()],
      });
    }

    await transaction.commit();
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    console.error("Could not update NAC game favorite.", error);
    throw error;
  } finally {
    transaction.close();
  }

  revalidatePath("/");
  revalidatePath("/cuenta");
}
