// Error de negocio con código HTTP y mensaje en español apto para mostrar al usuario.
export class ErrorApi extends Error {
  constructor(status, mensaje, detalles) {
    super(mensaje);
    this.status = status;
    this.detalles = detalles;
  }
}

export const noEncontrado = (que) => new ErrorApi(404, `${que} no encontrado`);
export const invalido = (mensaje, detalles) => new ErrorApi(400, mensaje, detalles);
export const conflicto = (mensaje) => new ErrorApi(409, mensaje);
