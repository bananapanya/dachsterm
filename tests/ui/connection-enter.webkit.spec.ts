import { test } from '@playwright/test';
import { enterAsksForTheSecret } from './connectionEnter';

// playwright.config.ts runs this file in WebKit, the macOS view's engine, on macOS only.
test('Enter on a session asks for its secret and waits for it in WebKit', enterAsksForTheSecret);
