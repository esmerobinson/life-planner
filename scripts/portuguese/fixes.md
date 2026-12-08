# Dom Casmurro source text: fixes log

Corrected `book.txt` (from the EPUB in ~/Downloads) against the 1899 Garnier edition as transcribed on
Portuguese Wikisource (https://pt.wikisource.org/wiki/Dom_Casmurro), with the Project Gutenberg
text (https://www.gutenberg.org/ebooks/55752, same 1899 edition) as a second source. Domínio Público
was not needed.

Checked paragraph by paragraph: chapters I-XX. Beyond XX only headings were touched (and LXXXIX and CXII restored).

Rules: the EPUB's modern spelling is kept (spelling differences are not slips). Fixed: scan/typo slips,
wrong words that break the sentence, punctuation slips, wrong or missing headings, paragraph breaks that
split a sentence. "para" numbers are the paragraph position in the EPUB-derived text before this pass
(1 = first paragraph after the heading).

## Headings

| Chapter | Before | After | Source |
|---|---|---|---|
| VIII | `CAPÍTULO VIII / E TEMPO` | `CAPÍTULO VIII / É TEMPO` | https://pt.wikisource.org/wiki/Dom_Casmurro/VIII |
| XVI | `CAPÍTULO VI / O ADMINISTRADOR INTERINO` | `CAPÍTULO XVI / O ADMINISTRADOR INTERINO` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVI |
| XXXIII | `CAPÍTULO XIXI / O PENTEADO` | `CAPÍTULO XXXIII / O PENTEADO` | https://pt.wikisource.org/wiki/Dom_Casmurro/XXXIII |
| LXXII | `CAPÍTULO LX / UMA REFORMA DRAMÁTICA` | `CAPÍTULO LXXII / UMA REFORMA DRAMÁTICA` | https://pt.wikisource.org/wiki/Dom_Casmurro/LXXII |
| CI | `CAPÍTULO CII/ NO CÉU` | `CAPÍTULO CI / NO CÉU` | https://pt.wikisource.org/wiki/Dom_Casmurro/CI |
| LXXXIX | (heading missing; text was the tail of the previous chapter) | `H|CAPÍTULO LXXXIX / A RECUSA` | https://pt.wikisource.org/wiki/Dom_Casmurro/LXXXIX |
| CXII | (heading missing; text was the tail of the previous chapter) | `H|CAPÍTULO CXII / AS IMITAÇÕES DE EZEQUIEL` | https://pt.wikisource.org/wiki/Dom_Casmurro/CXII |

## Text fixes (chapters I-XX)

| Chapter | Para | Kind | Before | After | Source |
|---|---|---|---|---|---|
| II | 2 | punct | `Um dia. há bastantes` | `Um dia, há bastantes` | https://pt.wikisource.org/wiki/Dom_Casmurro/II ; https://www.gutenberg.org/ebooks/55752 |
| II | 2 | scan | `nos blocos, de espaço` | `nos bicos, de espaço` | https://pt.wikisource.org/wiki/Dom_Casmurro/II ; https://www.gutenberg.org/ebooks/55752 |
| II | 6 | punct | `vá um homem consola-se` | `vá; um homem consola-se` | https://pt.wikisource.org/wiki/Dom_Casmurro/II ; https://www.gutenberg.org/ebooks/55752 |
| II | 6 | scan | `perde; mais falto eu` | `perde; mas falto eu` | https://pt.wikisource.org/wiki/Dom_Casmurro/II ; https://www.gutenberg.org/ebooks/55752 |
| II | 7 | punct | `pior, é outra cousa a certos respeitos, aquela` | `pior; é outra cousa. A certos respeitos, aquela` | https://pt.wikisource.org/wiki/Dom_Casmurro/II ; https://www.gutenberg.org/ebooks/55752 |
| II | 8 | punct | `Jurisprudência. filosofia` | `Jurisprudência, filosofia` | https://pt.wikisource.org/wiki/Dom_Casmurro/II ; https://www.gutenberg.org/ebooks/55752 |
| III | 23 | punct | `tio Cosme- Deus é que` | `tio Cosme; Deus é que` | https://pt.wikisource.org/wiki/Dom_Casmurro/III ; https://www.gutenberg.org/ebooks/55752 |
| III | 12 | punct | `do José Dias os pequenos` | `do José Dias; os pequenos` | https://pt.wikisource.org/wiki/Dom_Casmurro/III ; https://www.gutenberg.org/ebooks/55752 |
| III | 14 | punct | `--Pode ser minha senhora.` | `--Pode ser, minha senhora.` | https://pt.wikisource.org/wiki/Dom_Casmurro/III ; https://www.gutenberg.org/ebooks/55752 |
| III | 16 | punct | `sua mãe e depois a igreja` | `sua mãe. E depois a igreja` | https://pt.wikisource.org/wiki/Dom_Casmurro/III ; https://www.gutenberg.org/ebooks/55752 |
| III | 17 | scan | `-- Governo como a cara dele!` | `-- Governou como a cara dele!` | https://pt.wikisource.org/wiki/Dom_Casmurro/III ; https://www.gutenberg.org/ebooks/55752 |
| III | 18 | punct | `estou citando O que eu` | `estou citando. O que eu` | https://pt.wikisource.org/wiki/Dom_Casmurro/III ; https://www.gutenberg.org/ebooks/55752 |
| III | 24 | punct | `Ora esta pois isto é` | `Ora esta! Pois isto é` | https://pt.wikisource.org/wiki/Dom_Casmurro/III ; https://www.gutenberg.org/ebooks/55752 |
| III | 9-10 | split | `de maneira, que...` ¶ `Compreendo o seu gesto` | `de maneira, que... Compreendo o seu gesto` (one paragraph) | https://pt.wikisource.org/wiki/Dom_Casmurro/III ; https://www.gutenberg.org/ebooks/55752 |
| III | 10 | typo | `a alma candida...` | `a alma cândida...` (accent missing; the EPUB modernises accents everywhere else: cálculos, têm) | https://pt.wikisource.org/wiki/Dom_Casmurro/III ; https://www.gutenberg.org/ebooks/55752 |
| IV | 3 | scan | `arrastado se era dos preguiçosos` | `arrastado dos preguiçosos` | https://pt.wikisource.org/wiki/Dom_Casmurro/IV ; https://www.gutenberg.org/ebooks/55752 |
| V | 1 | typo | `a tal ponto ás bochechas` | `a tal ponto as bochechas` | https://pt.wikisource.org/wiki/Dom_Casmurro/V |
| V | 9 | punct | `ao sétimo dia. depois` | `ao sétimo dia, depois` | https://pt.wikisource.org/wiki/Dom_Casmurro/V ; https://www.gutenberg.org/ebooks/55752 |
| VI | 2 | punct | `quisesse ser. sorria` | `quisesse ser, sorria` | https://pt.wikisource.org/wiki/Dom_Casmurro/VI ; https://www.gutenberg.org/ebooks/55752 |
| IX | 5 | scan | `dos comprimirás, quando` | `dos comprimários, quando` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 5 | scan | `dos mesmos comprimirás.` | `dos mesmos comprimários.` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 5 | scan | `Há coros a numerosos` | `Há coros numerosos` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 9 | scan | `Raiael` | `Rafael` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 9 | scan | `passa do sem` | `passado sem` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 19 | scan | `poucos ao escolhidos` | `poucos os escolhidos` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 19 | scan | `recebe eu ouro` | `recebe em ouro` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 17 | scan | `está a além da composição` | `está a beleza da composição` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 17 | scan | `terceto do Aden` | `terceto do Éden` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 18 | scan | `se possa acha obra` | `se possa achar obra` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 18 | scan | `dizem c mesmo` | `dizem o mesmo` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 21 | punct | `Um dia. quando` | `Um dia, quando` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 21 | scan | `haver algum, pode ser` | `haver alguém, pode ser` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| X | 2 | scan | `um duo tecnicismo` | `um duo terníssimo` | https://pt.wikisource.org/wiki/Dom_Casmurro/X ; https://www.gutenberg.org/ebooks/55752 |
| X | 2 | scan | `depois um quatro...` | `depois um quatuor...` | https://pt.wikisource.org/wiki/Dom_Casmurro/X ; https://www.gutenberg.org/ebooks/55752 |
| X | 2 | scan | `vamos à primeira parte` | `vamos à primeira tarde` | https://pt.wikisource.org/wiki/Dom_Casmurro/X ; https://www.gutenberg.org/ebooks/55752 |
| XI | 2 | scan | `tio Cose,` | `tio Cosme,` | https://pt.wikisource.org/wiki/Dom_Casmurro/XI ; https://www.gutenberg.org/ebooks/55752 |
| XI | 3 | punct | `livros devotos. imagens` | `livros devotos, imagens` | https://pt.wikisource.org/wiki/Dom_Casmurro/XI ; https://www.gutenberg.org/ebooks/55752 |
| XI | 4 | scan | `podiam antes o seminário` | `pediam antes o seminário` | https://pt.wikisource.org/wiki/Dom_Casmurro/XI ; https://www.gutenberg.org/ebooks/55752 |
| XII | 10 | merge | `uma flor -⏎P\|outras pegava-me` | `uma flor; outras pegava-me` | https://pt.wikisource.org/wiki/Dom_Casmurro/XII ; https://www.gutenberg.org/ebooks/55752 |
| XII | 11 | punct | `repetição do dia. alguma` | `repetição do dia, alguma` | https://pt.wikisource.org/wiki/Dom_Casmurro/XII ; https://www.gutenberg.org/ebooks/55752 |
| XIII | 6 | punct | `nem taramela-abria-se` | `nem taramela, abria-se` | https://pt.wikisource.org/wiki/Dom_Casmurro/XIII ; https://www.gutenberg.org/ebooks/55752 |
| XIII | 6 | scan | `pendente o uma corda` | `pendente de uma corda` | https://pt.wikisource.org/wiki/Dom_Casmurro/XIII ; https://www.gutenberg.org/ebooks/55752 |
| XIII | 6 | scan | `do outro cor, muitas mesuras` | `do outro com muitas mesuras` | https://pt.wikisource.org/wiki/Dom_Casmurro/XIII ; https://www.gutenberg.org/ebooks/55752 |
| XIII | 6 | scan | `valem de si mesma,` | `valem de si mesmas,` | https://pt.wikisource.org/wiki/Dom_Casmurro/XIII ; https://www.gutenberg.org/ebooks/55752 |
| XIV | 4 | scan | `com o céu em nossas mãos, unindo` | `com o céu em nós. As mãos, unindo` | https://pt.wikisource.org/wiki/Dom_Casmurro/XIV ; https://www.gutenberg.org/ebooks/55752 |
| XIV | 4 | scan | `uma só, mm uma só` | `uma só, mas uma só` | https://pt.wikisource.org/wiki/Dom_Casmurro/XIV ; https://www.gutenberg.org/ebooks/55752 |
| XV | 13 | scan | `do que trouxe, entrada de Pádua` | `do que trouxe a entrada de Pádua` | https://pt.wikisource.org/wiki/Dom_Casmurro/XV ; https://www.gutenberg.org/ebooks/55752 |
| XV | 13 | merge | `devesse fazê-⏎P\|lo, para` | `devesse fazê-lo, para` | https://pt.wikisource.org/wiki/Dom_Casmurro/XV ; https://www.gutenberg.org/ebooks/55752 |
| XVI | 1 | scan | `como a tia, a mesma` | `como a filha, a mesma` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVI ; https://www.gutenberg.org/ebooks/55752 |
| XVI | 5 | scan | `Lembre se que` | `Lembre-se que` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVI ; https://www.gutenberg.org/ebooks/55752 |
| XVI | 9 | scan | `não; obrigação sua` | `não; é obrigação sua` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVI ; https://www.gutenberg.org/ebooks/55752 |
| XVI | 11 | punct | `foi sarando Pádua começou` | `foi sarando. Pádua começou` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVI ; https://www.gutenberg.org/ebooks/55752 |
| XVI | 11 | scan | `a conversa e dar notícias` | `a conversar e dar notícias` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVI ; https://www.gutenberg.org/ebooks/55752 |
| XVI | 12 | scan | `começou s falar` | `começou a falar` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVI ; https://www.gutenberg.org/ebooks/55752 |
| XVI | 15 | scan | `ou um dous meses` | `ou um ou dous meses` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVI ; https://www.gutenberg.org/ebooks/55752 |
| XVII | 2 | scan | `nem escolhermos o que roemos` | `nem escolhemos o que roemos` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 11 | scan | `não e ainda a Capitu` | `não era ainda a Capitu` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 13 | scan | `dono d. casa` | `dono da casa` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 20 | scan | `A tenção de Capitu` | `A atenção de Capitu` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 18 | scan | `neste pontos` | `neste ponto` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 27 | punct | `perfeição. como imperfeição` | `perfeição como imperfeição` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 44 | punct | `um dia. em vez` | `um dia, em vez` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 44 | scan | `minúncias cias` | `minúcias` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 41 | scan | `façam que lhe digo` | `faça o que lhe digo` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 37 | scan | `servir a vocês falará` | `servir a você, falará` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 41 | punct | `há dous meses D. Glória` | `há dous meses? D. Glória` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XVIII | 28 | punct | `chora Chora, porque` | `chora, Chora, porque` | https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII ; https://www.gutenberg.org/ebooks/55752 |
| XIX | 1 | scan | `voltei casa era noite` | `voltei a casa era noite` | https://pt.wikisource.org/wiki/Dom_Casmurro/XIX ; https://www.gutenberg.org/ebooks/55752 |
| XIX | 1 | punct | `sem falta. amanhã` | `sem falta, amanhã` | https://pt.wikisource.org/wiki/Dom_Casmurro/XIX ; https://www.gutenberg.org/ebooks/55752 |
| XIV | 1 | restore | `abertos ao prego, e sim dispostos:⏎P|Voltei-me` | `abertos ao prego, e assim dispostos:⏎P|BENTO CAPITOLINA⏎P|Voltei-me` | https://pt.wikisource.org/wiki/Dom_Casmurro/XIV ; https://www.gutenberg.org/ebooks/55752 |
| VI | - | variant (both 1899 transcriptions agree) | `pegou-me, afagou-me` | `apeou-me, afagou-me` | https://pt.wikisource.org/wiki/Dom_Casmurro/VI ; https://www.gutenberg.org/ebooks/55752 |
| XII | - | variant (both 1899 transcriptions agree) | `ensaiava o estilo` | `ensaiava o estio` | https://pt.wikisource.org/wiki/Dom_Casmurro/XII ; https://www.gutenberg.org/ebooks/55752 |
| XII | - | variant (both 1899 transcriptions agree) | `não estabelecemos logo` | `não restabelecemos logo` | https://pt.wikisource.org/wiki/Dom_Casmurro/XII ; https://www.gutenberg.org/ebooks/55752 |
| XII | - | variant (both 1899 transcriptions agree) | `a comoção que me davam` | `a emoção que me davam` | https://pt.wikisource.org/wiki/Dom_Casmurro/XII ; https://www.gutenberg.org/ebooks/55752 |
| IX | - | variant (both 1899 transcriptions agree) | `e do dó fez-se ré` | `e o dó fez-se ré` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| VII | 1 | case | `Minha Mãe` | `Minha mãe` | https://pt.wikisource.org/wiki/Dom_Casmurro/VII ; https://www.gutenberg.org/ebooks/55752 |
| VII | 2 | typo | `touca branca de folhas` | `touca branca de folhos` | https://pt.wikisource.org/wiki/Dom_Casmurro/VII ; https://www.gutenberg.org/ebooks/55752 |
| VIII | 1 | case | `é só um Capítulo` | `é só um capítulo` | https://pt.wikisource.org/wiki/Dom_Casmurro/VIII ; https://www.gutenberg.org/ebooks/55752 |
| IX | 3 | typo | `As vezes` | `Às vezes` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 8 | punct | `E depois, de beber` | `E, depois de beber` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 9 | punct | `os outros, e acaso … com o céu,--compôs` | `os outros,--e acaso … com o céu--compôs` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 10 | punct | `escutai-a emendai-a` | `escutai-a, emendai-a` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| IX | 17 | punct | `evitado com efeito, há` | `evitado. Com efeito, há` | https://pt.wikisource.org/wiki/Dom_Casmurro/IX ; https://www.gutenberg.org/ebooks/55752 |
| XI | 3 | punct | `para o altar quando íamos` | `para o altar. Quando íamos` | https://www.gutenberg.org/ebooks/55752 (line 671) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XI |
| XI | 3 | punct | `por outro nome Voltava` | `por outro nome. Voltava` | https://www.gutenberg.org/ebooks/55752 (line 680) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XI |
| XII | 10 | punct | `admiráveis - mas` | `admiráveis; mas` | https://www.gutenberg.org/ebooks/55752 (line 747) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XII |
| XIII | 9 | punct | `muro - vem cá` | `muro; vem cá` | https://www.gutenberg.org/ebooks/55752 (line 827) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XIII |
| XIV | 1 | case | `outro Capítulo` | `outro capítulo` | https://www.gutenberg.org/ebooks/55752 (line 891) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XIV |
| XV | 7 | punct | `mãe - fê-lo rir` | `mãe; fê-lo rir` | https://www.gutenberg.org/ebooks/55752 (line 947) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XV |
| XV | 13 | punct | `sério - eu estava` | `sério; eu estava` | https://www.gutenberg.org/ebooks/55752 (line 965) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XV |
| XVI | 11 | punct | `figura de - dous amigos` | `figura de dous amigos` | https://www.gutenberg.org/ebooks/55752 (line 1069) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XVI |
| XVI | 15 | word | `administração, ou um ou dous` | `administração, um ou dous` | https://www.gutenberg.org/ebooks/55752 (line 1082) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XVI |
| XVI | 18 | punct | `Ele fere e cura"` | `Ele fere e cura."` | https://www.gutenberg.org/ebooks/55752 (line 1093) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XVI |
| XVIII | 13 | punct | `um instante Mamãe é boa` | `um instante. Mamãe é boa` | https://www.gutenberg.org/ebooks/55752 (line 1178) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII |
| XVIII | 37 | punct | `elogiado, D. Glória` | `elogiado. D. Glória` | https://www.gutenberg.org/ebooks/55752 (line 1283) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII |
| XVIII | 44 | punct | `eterna Prometi` | `eterna. Prometi` | https://www.gutenberg.org/ebooks/55752 (line 1307) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII |
| XVIII | 44 | word | `Capitu repetiu, acentuando` | `Capitu repetiu-os, acentuando` | https://www.gutenberg.org/ebooks/55752 (line 1308) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XVIII |
| XIII | 2 | restore | (missing) | `--Capitu!` (own paragraph, after "…da casa ao pé:") | https://www.gutenberg.org/ebooks/55752 (line 795) ; https://pt.wikisource.org/wiki/Dom_Casmurro/XIII |
| XIV | 5 | punct | `leitora minha devota a limpeza` | `leitora minha devota; a limpeza` | https://www.gutenberg.org/ebooks/55752 ; https://pt.wikisource.org/wiki/Dom_Casmurro/XIV |
| XV | 13 | punct | `tarde é mister` | `tarde; é mister` | https://www.gutenberg.org/ebooks/55752 ; https://pt.wikisource.org/wiki/Dom_Casmurro/XV |
| I | 2 | punct | `-- Continue` | `--Continue` | https://www.gutenberg.org/ebooks/55752 |
| I | 3 | punct | `-- Já` | `--Já` | https://www.gutenberg.org/ebooks/55752 |
| I | 4 | punct | `-- São` | `--São` | https://www.gutenberg.org/ebooks/55752 |
| III | 16 | punct | `-- Governou` | `--Governou` | https://www.gutenberg.org/ebooks/55752 |
| III | 19 | punct | `-- É` | `--É` | https://www.gutenberg.org/ebooks/55752 |
| III | 21 | punct | `-- Eu?` | `--Eu?` | https://www.gutenberg.org/ebooks/55752 |
| XV | 4 | punct | `-- Capitu!` | `--Capitu!` | https://www.gutenberg.org/ebooks/55752 |
| XVIII | 39 | punct | `-- Então` | `--Então` | https://www.gutenberg.org/ebooks/55752 |
| XVIII | 40 | punct | `-- Isso` | `--Isso` | https://www.gutenberg.org/ebooks/55752 |
| XVIII | 41 | punct | `-- Mas` | `--Mas` | https://www.gutenberg.org/ebooks/55752 |

- XI–XX second pass (2026-12-08): a word-by-word comparison with Gutenberg found the slips above. Punctuation-only differences (comma vs semicolon) and paragraphing differences that do not split a sentence were left as the EPUB has them; the list is in the controller notes (proofread-XI-XX).
Notes on specific rows:
- XIV: the two names carved on the wall (BENTO / CAPITOLINA) were missing from the EPUB. Restored as one paragraph, `BENTO CAPITOLINA`, so chapter XIV now has one more paragraph than before.
- XII para 10 and XV para 13: the EPUB broke a sentence across two paragraphs (after "uma flor -" and "fazê-"). Merged, so XII and XV each have one fewer paragraph than before.
- LXXXIX ("A RECUSA") and CXII ("AS IMITAÇÕES DE EZEQUIEL"): their text was inside LXXXVIII and CXI. Headings inserted at the start of their text ("Minha Mãe" -> "Minha mãe" in the first line of LXXXIX). Chapter count is now 148. The rest of those two chapters has not been proofread.
- Not checked beyond XX (known leftovers seen in passing, for later): LXXXIX "Perder um dia de seminário Fiz-lhe" is missing the ellipsis; CXI/CXII contain similar punctuation slips.

## Differences found and deliberately kept (edition variants, real words, not slips)

Left as in the EPUB (the word variants where both 1899 transcriptions agree were switched to the 1899 word in a later pass and are in the table above). Flagged here in case you want any switched to the 1899 reading.

- I: "num trem" (1899: "no trem"); "que, como eu estava cansado" (1899: no comma after "que").
- II: "Padre Luís" (1899: "padre Luiz").
- IV: "servia a prolongar" (1899: "servir a prolongar"); "um arco de aço" (1899: "um aro de aço").
- V: "disseram-me; não me lembra" (1899: comma).
- XII (sources disagree, EPUB kept): "dizia que os dela eram muito mais lindos que os meus" (Gutenberg agrees with the EPUB; only Wikisource drops "os dela").
- VII (sources disagree, EPUB kept): "por lhe ter ficado a esperança" (Gutenberg: "tirado"; Wikisource agrees with the EPUB).
- various: comma/semicolon differences ("tio Cosme, ..."), "mas uma promessa assim" (1899 has a comma), "Quê..." (1899 "Quê...?"), "boa demais" (1899 "de mais"), "Chorou por quê?" (1899 "porque?").
- Modern spelling throughout (xale/chale, ótimo/optimo, Itaguaí/Itaguahy, and so on) is the EPUB's and was not touched.

