.PHONY: format lint test live_test clean

format:
	ruff format openai_agents_tinyfish tests
	ruff check --fix openai_agents_tinyfish tests

lint:
	ruff check openai_agents_tinyfish tests
	ruff format --check openai_agents_tinyfish tests
	mypy openai_agents_tinyfish

test:
	pytest tests -v -m "not live"

live_test:
	pytest tests -v -m live

clean:
	rm -rf build dist *.egg-info .pytest_cache .mypy_cache .ruff_cache
	find . -type d -name __pycache__ -exec rm -rf {} +
