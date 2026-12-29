.PHONY: format lint test live_test clean

format:
	ruff format smolagents_tinyfish tests
	ruff check --fix smolagents_tinyfish tests

lint:
	ruff check smolagents_tinyfish tests
	ruff format --check smolagents_tinyfish tests
	mypy smolagents_tinyfish

test:
	pytest tests -v -m "not live"

live_test:
	pytest tests -v -m live

clean:
	rm -rf build dist *.egg-info .pytest_cache .mypy_cache .ruff_cache
	find . -type d -name __pycache__ -exec rm -rf {} +
