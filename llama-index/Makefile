.PHONY: all format lint test live_test clean

all: format lint test

format:
	ruff format llama_index tests examples
	ruff check --fix llama_index tests examples

lint:
	ruff check llama_index tests examples
	ruff format --check llama_index tests examples
	mypy llama_index

test:
	pytest tests -m "not live" -v

live_test:
	pytest tests -m live -v

clean:
	rm -rf build dist *.egg-info .pytest_cache .mypy_cache .ruff_cache
	find . -type d -name __pycache__ -exec rm -rf {} +
