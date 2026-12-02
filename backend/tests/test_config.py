import pytest
from pydantic import ValidationError

from app.config import Settings


def test_unknown_app_env_is_refused():
    # A typo such as "prod" must not silently switch the production checks off.
    with pytest.raises(ValidationError):
        Settings(app_env="prod", _env_file=None)


def test_app_env_is_trimmed_and_lowercased():
    assert Settings(app_env=" Development ", _env_file=None).app_env == "development"
