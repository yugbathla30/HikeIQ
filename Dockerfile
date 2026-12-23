FROM node:22-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
# rasterio's wheels need libexpat from the system.
RUN apt-get update && apt-get install -y --no-install-recommends libexpat1 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY hikeiq/ hikeiq/
COPY --from=web /app/web/dist web/dist
RUN useradd --system hikeiq
USER hikeiq
EXPOSE 8000
CMD ["sh", "-c", "python -m hikeiq serve --host 0.0.0.0 --port ${PORT:-8000}"]
