import "./style.css";
import { startGame } from "./game.ts";

const canvas = document.querySelector<HTMLCanvasElement>("#pitch");
if (!canvas) {
  throw new Error("Saha canvas bulunamadı");
}

startGame(canvas);
