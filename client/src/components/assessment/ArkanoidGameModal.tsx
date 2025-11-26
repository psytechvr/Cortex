import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

interface ArkanoidGameModalProps {
  isOpen: boolean;
  onClose?: () => void;
  allowClose?: boolean; // Whether to show close button (default: false during submission)
}

export default function ArkanoidGameModal({ isOpen, onClose, allowClose = false }: ArkanoidGameModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [gameStarted, setGameStarted] = useState(false);
  const gameStateRef = useRef<{
    x: number;
    y: number;
    dx: number;
    dy: number;
    paddleX: number;
    right: boolean;
    left: boolean;
    bricks: Array<Array<{ x: number; y: number; status: number }>>;
    animationId: number | null;
    started: boolean;
  } | null>(null);

  useEffect(() => {
    if (!isOpen || !canvasRef.current) {
      // Cleanup if modal closes
      if (gameStateRef.current?.animationId !== null && gameStateRef.current?.animationId !== undefined) {
        cancelAnimationFrame(gameStateRef.current.animationId);
        gameStateRef.current.animationId = null;
      }
      setGameStarted(false);
      return;
    }

    const c = canvasRef.current;
    const ctx = c.getContext("2d");
    if (!ctx) return;

    // Cleanup any existing game loop
    if (gameStateRef.current?.animationId !== null && gameStateRef.current?.animationId !== undefined) {
      cancelAnimationFrame(gameStateRef.current.animationId);
    }

    // Initialize game state
    const brickRow = 3;
    const brickCol = 5;
    const brickW = 75;
    const brickH = 20;
    const brickP = 10;
    const brickOffTop = 30;
    const brickOffLeft = 30;

    const state = {
      x: c.width / 2,
      y: c.height - 30,
      dx: 2, // Slower ball speed
      dy: -2, // Slower ball speed
      paddleW: 75,
      paddleX: (c.width - 75) / 2,
      right: false,
      left: false,
      bricks: [] as Array<Array<{ x: number; y: number; status: number }>>,
      animationId: null as number | null,
      started: false,
    };

    // Initialize bricks
    for (let r = 0; r < brickRow; r++) {
      state.bricks[r] = [];
      for (let c2 = 0; c2 < brickCol; c2++) {
        state.bricks[r][c2] = { x: 0, y: 0, status: 1 };
      }
    }

    gameStateRef.current = state;

    // Draw functions
    const drawBall = () => {
      ctx.beginPath();
      ctx.arc(state.x, state.y, 8, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
    };

    const drawPaddle = () => {
      ctx.fillStyle = "#fff";
      ctx.fillRect(state.paddleX, c.height - 10, state.paddleW, 10);
    };

    const drawBricks = () => {
      for (let r = 0; r < brickRow; r++) {
        for (let c2 = 0; c2 < brickCol; c2++) {
          const b = state.bricks[r][c2];
          if (b.status === 1) {
            const bx = c2 * (brickW + brickP) + brickOffLeft;
            const by = r * (brickH + brickP) + brickOffTop;
            b.x = bx;
            b.y = by;
            ctx.fillStyle = "#fff";
            ctx.fillRect(bx, by, brickW, brickH);
          }
        }
      }
    };

    const collision = () => {
      for (let r = 0; r < brickRow; r++) {
        for (let c2 = 0; c2 < brickCol; c2++) {
          const b = state.bricks[r][c2];
          if (b.status === 1) {
            if (state.x > b.x && state.x < b.x + brickW && state.y > b.y && state.y < b.y + brickH) {
              state.dy = -state.dy;
              b.status = 0;
            }
          }
        }
      }
    };

    const draw = () => {
      ctx.clearRect(0, 0, c.width, c.height);
      drawBricks();
      drawBall();
      drawPaddle();
      
      // Only update game logic if started
      if (state.started) {
        collision();

        // Ball collision with walls
        if (state.x + state.dx > c.width - 8 || state.x + state.dx < 8) {
          state.dx = -state.dx;
        }
        if (state.y + state.dy < 8) {
          state.dy = -state.dy;
        } else if (state.y + state.dy > c.height - 8) {
          // Ball collision with paddle or bottom
          if (state.x > state.paddleX && state.x < state.paddleX + state.paddleW) {
            state.dy = -state.dy;
          } else {
            // Game over - reset
            state.x = c.width / 2;
            state.y = c.height - 30;
            state.dx = 2; // Slower reset speed
            state.dy = -2; // Slower reset speed
            state.paddleX = (c.width - state.paddleW) / 2;
            state.started = false;
            setGameStarted(false);
            // Reset bricks
            for (let r = 0; r < brickRow; r++) {
              for (let c2 = 0; c2 < brickCol; c2++) {
                state.bricks[r][c2].status = 1;
              }
            }
          }
        }

        // Move paddle
        if (state.right && state.paddleX < c.width - state.paddleW) {
          state.paddleX += 5;
        } else if (state.left && state.paddleX > 0) {
          state.paddleX -= 5;
        }

        // Move ball
        state.x += state.dx;
        state.y += state.dy;
      } else {
        // Show "Press arrow key to start" message on canvas
        ctx.fillStyle = "#fff";
        ctx.font = "20px Arial";
        ctx.textAlign = "center";
        ctx.fillText("Press ← or → to start", c.width / 2, c.height / 2);
      }

      state.animationId = requestAnimationFrame(draw);
    };

    // Keyboard event handlers
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        
        // Start game on first arrow key press
        if (!state.started) {
          state.started = true;
          setGameStarted(true);
        }
      }
      if (e.key === "ArrowRight") {
        state.right = true;
      } else if (e.key === "ArrowLeft") {
        state.left = true;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
      }
      if (e.key === "ArrowRight") {
        state.right = false;
      } else if (e.key === "ArrowLeft") {
        state.left = false;
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("keyup", handleKeyUp);

    // Start render loop (game logic only runs when started)
    draw();
    
    // Reset game started state when modal opens
    setGameStarted(false);

    // Cleanup
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("keyup", handleKeyUp);
      if (state.animationId !== null) {
        cancelAnimationFrame(state.animationId);
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-75">
      <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full mx-4 p-6 relative">
        {allowClose && onClose && (
          <button
            onClick={onClose}
            className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        )}
        
        <div className="text-center mb-4">
          <h2 className="text-2xl font-bold text-gray-800 mb-2">
            Want to play a game while waiting?
          </h2>
          {!gameStarted ? (
            <p className="text-gray-600 mb-1">
              Press <kbd className="px-2 py-1 bg-gray-100 border border-gray-300 rounded text-sm">←</kbd> or{" "}
              <kbd className="px-2 py-1 bg-gray-100 border border-gray-300 rounded text-sm">→</kbd> to start
            </p>
          ) : (
            <p className="text-gray-600 mb-1">
              Use <kbd className="px-2 py-1 bg-gray-100 border border-gray-300 rounded text-sm">←</kbd> and{" "}
              <kbd className="px-2 py-1 bg-gray-100 border border-gray-300 rounded text-sm">→</kbd> arrow keys to move the paddle
            </p>
          )}
          <p className="text-sm text-gray-500">
            Break all the bricks to win!
          </p>
        </div>

        <div className="flex justify-center">
          <canvas
            ref={canvasRef}
            width={480}
            height={320}
            className="block bg-[#111] rounded"
            style={{ imageRendering: "pixelated" }}
          />
        </div>
      </div>
    </div>
  );
}

