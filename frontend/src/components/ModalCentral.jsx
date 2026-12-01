import { useEffect, useRef } from "react";
import Modal from "react-modal";
import { X } from "lucide-react";
import "./ModalCentral.css";

// Deve acompanhar a duração das transições em ModalCentral.css
const DURACAO_ANIMACAO_MS = 180;

/**
 * Card fixo no centro da tela, usado pelas visões ampliadas do gráfico de nível
 * ("Expandir" e "Ver medidas de dispersão e detalhes"). Dimensões, overlay,
 * sombra e animação ficam só em ModalCentral.css, para as duas visões serem
 * idênticas. Fecha pelo botão X (BotaoFecharModal), pela tecla Esc e por clique
 * no overlay (comportamento padrão do react-modal).
 * - chaveConteudo: muda quando o conteúdo é trocado com o card aberto
 *   (ex.: expandido → dispersão); o foco volta ao card para o Esc seguir funcionando
 */
/* - baixo: card um pouco mais baixo (visão "medidas de dispersão") */
export default function ModalCentral({ aberto, onFechar, rotulo, chaveConteudo, baixo = false, children }) {
  const conteudoRef = useRef(null);

  // O react-modal só escuta o Esc dentro do card: se o elemento focado sumir
  // na troca de conteúdo, o foco cairia no body
  useEffect(() => {
    if (aberto) conteudoRef.current?.focus();
  }, [aberto, chaveConteudo]);

  return (
    <Modal
      isOpen={aberto}
      contentRef={(el) => (conteudoRef.current = el)}
      onRequestClose={onFechar}
      contentLabel={rotulo}
      closeTimeoutMS={DURACAO_ANIMACAO_MS}
      className={{
        base: baixo ? "modal-central modal-central--baixo" : "modal-central",
        afterOpen: "modal-central--aberto",
        beforeClose: "modal-central--fechando"
      }}
      overlayClassName={{
        base: "overlay-central",
        afterOpen: "overlay-central--aberto",
        beforeClose: "overlay-central--fechando"
      }}
    >
      {children}
    </Modal>
  );
}

export function BotaoFecharModal({ onClick }) {
  return (
    <button type="button" onClick={onClick} title="Fechar" aria-label="Fechar" className="modal-central__fechar">
      <X size={15} />
    </button>
  );
}
