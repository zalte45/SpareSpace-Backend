import { Router } from "express";
import * as favoriteController from "../controllers/favorite.controller.js";
import { protect } from "../middleware/auth.middleware.js";

const favoriteRouter = Router();

favoriteRouter.get("/favorite", protect, favoriteController.getFavorites);
favoriteRouter.post("/favorite", protect, favoriteController.toggleFavorite);

export default favoriteRouter;
