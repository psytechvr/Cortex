# Build stage
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY client/package*.json ./client/

# Install all dependencies (including dev dependencies for build)
RUN npm ci --legacy-peer-deps

# Copy source code
COPY . .

# Build the application
RUN npm run build

# Production stage
FROM node:20-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./
COPY client/package*.json ./client/

# Install production dependencies only
# Use --omit=dev (newer npm syntax) instead of --only=production
# Ignore scripts to avoid postinstall issues with deprecated packages
# Cache bust: ensure fresh install (updated 2025-12-02)
RUN npm ci --omit=dev --legacy-peer-deps --ignore-scripts

# Copy built files from builder
COPY --from=builder /app/dist ./dist

# Copy shared schema (needed at runtime)
COPY --from=builder /app/shared ./shared

# Expose port (Cloud Run uses PORT environment variable)
EXPOSE 8080

# Set environment to production
ENV NODE_ENV=production
ENV PORT=8080

# Start the server
CMD ["node", "dist/index.js"]

