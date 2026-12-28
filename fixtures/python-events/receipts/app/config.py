from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    kafka_servers: str = "localhost:9092"
    refund_topic: str = "refunds.made"


settings = Settings()
