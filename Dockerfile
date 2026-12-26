FROM python:3.12-slim
WORKDIR /app
COPY tomato ./tomato
RUN useradd --create-home app && mkdir /data && chown app:app /data
USER app
ENV HOST=0.0.0.0 PORT=8000 DB_PATH=/data/tomato.db
EXPOSE 8000
CMD ["python", "-m", "tomato.server"]
