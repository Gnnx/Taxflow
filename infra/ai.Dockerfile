# TAXFLOW AI — intelligence service (FastAPI)
FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /srv

RUN useradd --system --uid 10001 --create-home taxflow
COPY services/ai/requirements.txt requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY services/ai/app app
RUN chown -R taxflow:taxflow /srv
USER taxflow

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/healthz').status==200 else 1)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
