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
  const [points, setPoints] = useState(0);
  const [level, setLevel] = useState(1);
  const levelRef = useRef(1); // Track level in ref for use in game loop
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
    baseSpeed: number; // Base speed for current level
  } | null>(null);

  useEffect(() => {
    if (!isOpen || !canvasRef.current) {
      // Cleanup if modal closes
      if (gameStateRef.current?.animationId !== null && gameStateRef.current?.animationId !== undefined) {
        cancelAnimationFrame(gameStateRef.current.animationId);
        gameStateRef.current.animationId = null;
      }
      setGameStarted(false);
      setPoints(0);
      setLevel(1);
      levelRef.current = 1;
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

    // Calculate base speed based on current level (increases by 0.5 per level)
    const baseSpeed = 2 + (levelRef.current - 1) * 0.5;

    const state = {
      x: c.width / 2,
      y: c.height - 30,
      dx: baseSpeed, // Speed increases with level
      dy: -baseSpeed, // Speed increases with level
      paddleW: 75,
      paddleX: (c.width - 75) / 2,
      right: false,
      left: false,
      bricks: [] as Array<Array<{ x: number; y: number; status: number }>>,
      animationId: null as number | null,
      started: false,
      baseSpeed: baseSpeed,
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
              // Add point when brick is destroyed
              setPoints(prev => prev + 1);
            }
          }
        }
      }
    };

    // Check if all bricks are destroyed
    const checkLevelComplete = () => {
      for (let r = 0; r < brickRow; r++) {
        for (let c2 = 0; c2 < brickCol; c2++) {
          if (state.bricks[r][c2].status === 1) {
            return false;
          }
        }
      }
      return true;
    };

    // Start next level
    const startNextLevel = () => {
      const newLevel = levelRef.current + 1;
      const newBaseSpeed = 2 + (newLevel - 1) * 0.5;
      
      // Update level state and ref
      levelRef.current = newLevel;
      setLevel(newLevel);
      
      // Reset ball position
      state.x = c.width / 2;
      state.y = c.height - 30;
      state.dx = newBaseSpeed;
      state.dy = -newBaseSpeed;
      state.paddleX = (c.width - state.paddleW) / 2;
      state.baseSpeed = newBaseSpeed;
      
      // Reset bricks
      for (let r = 0; r < brickRow; r++) {
        for (let c2 = 0; c2 < brickCol; c2++) {
          state.bricks[r][c2].status = 1;
        }
      }
      
      // Pause briefly before starting next level
      state.started = false;
      setGameStarted(false);
      
      // Auto-start next level after a short delay
      setTimeout(() => {
        if (gameStateRef.current) {
          gameStateRef.current.started = true;
          setGameStarted(true);
        }
      }, 1000);
    };

    const draw = () => {
      ctx.clearRect(0, 0, c.width, c.height);
      drawBricks();
      drawBall();
      drawPaddle();
      
      // Only update game logic if started
      if (state.started) {
        collision();

        // Check if level is complete
        if (checkLevelComplete()) {
          startNextLevel();
        }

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
            state.dx = state.baseSpeed;
            state.dy = -state.baseSpeed;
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
        // Show message on canvas
        ctx.fillStyle = "#fff";
        ctx.font = "20px Arial";
        ctx.textAlign = "center";
        // Show level starting message if level > 1 and game is paused (between levels)
        if (levelRef.current > 1) {
          ctx.fillText(`Level ${levelRef.current} Starting...`, c.width / 2, c.height / 2);
        } else {
          ctx.fillText("Press ← or → to start", c.width / 2, c.height / 2);
        }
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
    
    // Reset game started state when modal opens (but keep points and level)
    setGameStarted(false);

    // Cleanup
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("keyup", handleKeyUp);
      if (state.animationId !== null) {
        cancelAnimationFrame(state.animationId);
      }
    };
  }, [isOpen]); // Only reinitialize when modal opens/closes, not when level changes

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
            Want to play a game while waiting for your assessment to finish uploading?
          </h2>
          <div className="flex justify-center gap-6 mb-2">
            <div className="text-lg font-semibold text-gray-700">
              Points: <span className="text-blue-600">{points}</span>
            </div>
            <div className="text-lg font-semibold text-gray-700">
              Level: <span className="text-green-600">{level}</span>
            </div>
          </div>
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
            Break all the bricks to advance to the next level!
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

