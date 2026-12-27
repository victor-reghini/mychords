/**
 * SiteMenu.js
 * Menu das seções em telas estreitas: uma gaveta que abre pela esquerda.
 * No desktop o mesmo menu fica sempre visível no cabeçalho (style.css).
 */

export class SiteMenu {
    init() {
        this.menu = document.getElementById('site-menu');
        this.openBtn = document.getElementById('menu-open-btn');
        // Fora de alcance do teclado e do leitor de tela enquanto a gaveta está aberta
        this.outside = document.querySelectorAll('#menu-open-btn, .brand-title, #theme-btn, main, footer');

        this.openBtn.addEventListener('click', () => this._toggle(true));
        document.getElementById('menu-close-btn').addEventListener('click', () => this._toggle(false));
        document.getElementById('menu-backdrop').addEventListener('click', () => this._toggle(false));
        this.menu.addEventListener('click', (e) => {
            if (e.target.closest('.nav-tab-btn')) this._toggle(false);
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') this._toggle(false);
        });
        // A tela cresceu (celular girado, janela ampliada) e o botão do menu sumiu
        window.addEventListener('resize', () => {
            if (!this.openBtn.offsetWidth) this._toggle(false);
        });
    }

    _toggle(isOpen) {
        if (this.menu.classList.contains('is-open') === isOpen) return;
        this.menu.classList.toggle('is-open', isOpen);
        this.openBtn.setAttribute('aria-expanded', String(isOpen));
        this.outside.forEach(element => { element.inert = isOpen; });
        if (isOpen) this.menu.querySelector('.nav-tab-btn.active').focus();
        else this.openBtn.focus();
    }
}
