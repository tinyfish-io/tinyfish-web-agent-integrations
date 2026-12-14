.PHONY: format lint test live_test clean

format:
	ruff format llama_index tests
	ruff check --fix llama_index tests

lint:
	ruff check llama_index tests
	ruff format --check llama_index tests
	mypy llama_index

test:
	pytest tests -v -m "not live"

live_test:
	pytest tests -v -m live

clean:
	rm -rf build dist *.egg-info .pytest_cache .mypy_cache .ruff_cache
	find . -type d -name __pycache__ -exec rm -rf {} +
