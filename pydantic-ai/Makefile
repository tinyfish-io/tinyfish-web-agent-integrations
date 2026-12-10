.PHONY: format lint test live_test clean

format:
	ruff format pydantic_ai_tinyfish tests
	ruff check --fix pydantic_ai_tinyfish tests

lint:
	ruff check pydantic_ai_tinyfish tests
	ruff format --check pydantic_ai_tinyfish tests
	mypy pydantic_ai_tinyfish

test:
	pytest tests -v -m "not live"

live_test:
	pytest tests -v -m live

clean:
	rm -rf build dist *.egg-info .pytest_cache .mypy_cache .ruff_cache
	find . -type d -name __pycache__ -exec rm -rf {} +
