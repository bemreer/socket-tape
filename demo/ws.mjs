// Fake backend: a random-walk price feed on ws://localhost:8081/prices
import { WebSocketServer } from "ws";

const server = new WebSocketServer({ port: 8081 });
server.on("connection", (socket) => {
  let price = 100;
  let seq = 0;
  socket.send(JSON.stringify({ type: "hello" }));
  const timer = setInterval(() => {
    price = Math.max(1, price + (Math.random() - 0.5) * 4);
    socket.send(JSON.stringify({ type: "price", seq: ++seq, price: Number(price.toFixed(2)) }));
  }, 200);
  socket.on("close", () => clearInterval(timer));
});
console.log("Fake backend on ws://localhost:8081 (Ctrl+C to take it down)");
