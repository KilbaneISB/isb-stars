<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/drive/1d0JEN1AI-E_V5aop_9HxJ6Ddc5v9ooo2

## Run Locally

Prerequisites: Node.js 18+

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create `.env.local` and set your Gemini key (optional):
   ```bash
   echo GEMINI_API_KEY=your_key_here > .env.local
   ```
3. Start dev server:
   ```bash
   npm run dev
   ```

## Build and run production locally

```bash
npm run build
npm start
```

This serves the built client from `dist/` and runs the Socket.IO server on `PORT` (default 8080).

## Deploy to Google Cloud Run

Prerequisites:
- Install Google Cloud SDK and run `gcloud init`
- Enable APIs: Cloud Run, Artifact Registry

Build and deploy:
```bash
gcloud services enable run.googleapis.com artifactregistry.googleapis.com
gcloud artifacts repositories create isb-stars --repository-format=docker --location=us-central1 --description="ISB-Stars images" || true

PROJECT_ID=$(gcloud config get-value project)
REGION=us-central1
IMAGE="us-central1-docker.pkg.dev/$PROJECT_ID/isb-stars/isb-stars:$(date +%Y%m%d-%H%M%S)"

gcloud builds submit --tag "$IMAGE" .

gcloud run deploy isb-stars \
  --image "$IMAGE" \
  --platform managed \
  --region "$REGION" \
  --allow-unauthenticated \
  --port 8080 \
  --set-env-vars API_KEY=$GEMINI_API_KEY
```

Open the Cloud Run URL printed after deploy. Share that URL with players.

## Player Avatars (faces)

Place image files in `public/faces/` (e.g., `.png`, `.jpg`, `.webp`). On server start, each connecting player is assigned a random face from that folder. Images are served at `/faces/<filename>` and drawn clipped to a circle in the canvas.

Example structure:

```
public/
  faces/
    alice.png
    bob.jpg
    carol.webp
  items/
    math.png
    physics.png
    english.png
```
