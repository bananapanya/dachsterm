import { test } from '@playwright/test';
import { enterAsksForTheSecret } from './connectionEnter';

test('Enter on a session asks for its secret and waits for it', enterAsksForTheSecret);
