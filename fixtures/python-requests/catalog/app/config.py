from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="shop_")

    orders_url: str
    page_size: int = 20


@lru_cache
def get_settings() -> Settings:
    return Settings()
