import os

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    NEXT_PREFIX: str = "/v2"


settings = Settings()


def prefix_of(name: str) -> str:
    return os.environ[f"{name.upper()}_PREFIX"]
