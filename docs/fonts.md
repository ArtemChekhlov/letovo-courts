# Шрифты и значки

Mini App загружает шрифты со своего домена. Для установки сервера и запуска тестов достаточно файлов в [public/fonts](../public/fonts/). Python нужен только для изменения набора значков.

| Семейство | Исходный пакет npm | Лицензия |
| --- | --- | --- |
| Golos Text | `@fontsource-variable/golos-text@5.3.1` | [SIL OFL 1.1](../public/fonts/golos-text-LICENSE.txt) |
| Manrope | `@fontsource-variable/manrope@5.3.2` | [SIL OFL 1.1](../public/fonts/manrope-LICENSE.txt) |
| Material Symbols Rounded | `material-symbols@0.51.0` | [Apache 2.0](../public/fonts/material-symbols-LICENSE.txt) |

Для текстовых шрифтов взяты файлы `files/<семейство>-<алфавит>-wght-normal.woff2` с алфавитами `latin` и `cyrillic`. В локальных именах удалено `-wght-normal`. Диапазоны символов описаны в [fonts.css](../public/fonts.css).

## Как добавить значок

Добавьте имя лигатуры в `ICONS` в [скрипте](../scripts/subset-icons.py), затем выполните команды из корня проекта. Скрипт сохраняет только нужные лигатуры, фиксирует насыщенность, оптический размер и контраст. Ось заливки остаётся доступна в CSS. Неизвестное имя прерывает сборку.

```sh
mkdir -p outputs/fonts
npm pack material-symbols@0.51.0 --pack-destination outputs/fonts
tar -xOf outputs/fonts/material-symbols-0.51.0.tgz package/material-symbols-rounded.woff2 > outputs/fonts/rounded.woff2
python3 -m venv outputs/fonts/venv
outputs/fonts/venv/bin/python -m pip install fonttools==4.61.1 brotli==1.2.1
outputs/fonts/venv/bin/python scripts/subset-icons.py outputs/fonts/rounded.woff2 public/fonts/material-symbols-rounded.woff2
npm run test:mobile
```
